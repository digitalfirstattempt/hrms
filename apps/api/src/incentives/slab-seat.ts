import { fromDbDate, monthStartOf, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import {
  droppedOutsidePeriod,
  SLAB_RAISABLE,
  STANDING_INCENTIVE,
} from './incentive-sync.js';
import {
  coveredByEarlier,
  heldByLater,
  type LinkedSeat,
  loadLinkedSeats,
  REPLACED_JOINING,
} from './seat-earner.js';

/**
 * One seat counts once per side in monthly slabs (T-2544a, D-22550). A slab row is one per rule, person and month with no
 * `joiningId`, so which joinings it counted is worked out here from the logs, as they stood when the row was raised.
 * The raise sweep, its top-up, the closure-slab count, the slab label (`slab-membership.ts`) and the expected amounts all ask this file.
 */
type SlabSeatDb = Pick<Prisma.TransactionClient, 'incentive' | 'joining'>;

/** The standing rows that counted a joining. */
type SlabRows = readonly Pick<SlabRow, 'ruleId' | 'recipientId' | 'month'>[];

/** A linked seat as the slabs read it: `slab` is set, the joining the seat's slab money stands on. */
export type SlabSeat = LinkedSeat & {
  slabRows: Readonly<Record<IncentiveRoleScope, SlabRows>>;
  /** Whether the one in the seat now is Joined, or dropped outside the period: a client owes the seat's fee. */
  filled: boolean;
};

export type SlabSeats = ReadonlyMap<string, SlabSeat>;

/** Adds to linked seats what `loadLinkedSeats` does not read: the slabs (`loadSlabSeats`), and the claims (`claimSeats`). */
export type SettleSeats = (
  seats: ReadonlyMap<string, LinkedSeat>,
) => Promise<SlabSeats>;

/** The joinings a slab month reads: those it can raise for, and the replaced ones, which stay in the month that counted them. */
export const SLAB_COUNTED: Prisma.JoiningWhereInput = {
  OR: [SLAB_RAISABLE, REPLACED_JOINING],
};

const OLDEST_FIRST = { orderBy: { createdAt: 'asc' } } as const;

/** What a member of a seat was, and every change of it that decides whether a slab counts it. */
const MEMBER_SELECT = {
  id: true,
  joiningDate: true,
  changes: { ...OLDEST_FIRST, select: { createdAt: true, fromDate: true } },
  // When it took the seat.
  replacementFor: { select: { closedAt: true } },
  replacementCases: {
    select: { createdAt: true, closedAt: true, status: true, note: true },
  },
  submission: {
    select: {
      stage: true,
      stageChanges: {
        ...OLDEST_FIRST,
        select: { createdAt: true, fromStage: true, toStage: true },
      },
      owner: {
        select: {
          id: true,
          reportsToId: true,
          userChanges: {
            ...OLDEST_FIRST,
            where: { kind: 'REPORTING_LINE' },
            select: { createdAt: true, fromReportsToId: true },
          },
        },
      },
      requirement: {
        select: {
          clientId: true,
          payoutTerms: {
            where: { userId: { not: null } },
            select: { userId: true },
          },
          payoutTermChanges: {
            ...OLDEST_FIRST,
            where: { userId: { not: null } },
            select: { createdAt: true, userId: true, fromValue: true },
          },
        },
      },
    },
  },
} satisfies Prisma.JoiningSelect;

type Member = Prisma.JoiningGetPayload<{ select: typeof MEMBER_SELECT }>;

const SLAB_ROW_SELECT = {
  ruleId: true,
  recipientId: true,
  month: true,
  createdAt: true,
  rule: {
    select: {
      roleScope: true,
      clientId: true,
      activeFrom: true,
      changes: {
        ...OLDEST_FIRST,
        select: { createdAt: true, fromValue: true },
      },
    },
  },
} satisfies Prisma.IncentiveSelect;

type SlabRow = Prisma.IncentiveGetPayload<{ select: typeof SLAB_ROW_SELECT }>;

/** What a value was at `at`: what the first later change replaced, else what it is now. `changes` are oldest first. */
function asOf<C extends { createdAt: Date }, V>(
  changes: readonly C[],
  at: Date,
  before: (change: C) => V,
  now: V,
): V {
  const next = changes.find((change) => change.createdAt > at);
  return next ? before(next) : now;
}

/** The person the member's incentive went to on this side at `at`: its owner, or the owner's Team Lead then. */
function personAt(
  { submission: { owner } }: Member,
  side: IncentiveRoleScope,
  at: Date,
): string | null {
  return side === 'RECRUITER'
    ? owner.id
    : asOf(
        owner.userChanges,
        at,
        (change) => change.fromReportsToId,
        owner.reportsToId,
      );
}

/** Whether `SLAB_RAISABLE` held for the member at `at`: at Joined, or dropped after joining with no replacement owed. */
function raisableAt(member: Member, at: Date): boolean {
  const { stage, stageChanges } = member.submission;
  const then = asOf(stageChanges, at, (change) => change.fromStage, stage);
  if (then === 'JOINED') return true;
  if (then !== 'DROPPED') return false;
  const joined = stageChanges.some(
    (change) => change.toStage === 'JOINED' && change.createdAt <= at,
  );
  // A case still open at `at` owed a replacement, whatever became of it later.
  const cases = member.replacementCases
    .filter((c) => c.createdAt <= at)
    .map((c) =>
      c.closedAt !== null && c.closedAt <= at
        ? c
        : { status: 'OPEN', note: null },
    );
  return (
    joined &&
    droppedOutsidePeriod({
      droppedOn: at,
      submission: { stage: then },
      replacementCases: cases,
    })
  );
}

/** The client a rule named at `at` (null = every client), read from the values its later edit replaced. */
function ruleClientAt(rule: NonNullable<SlabRow['rule']>, at: Date) {
  return asOf(
    rule.changes,
    at,
    ({ fromValue }) => {
      const was =
        fromValue !== null &&
        typeof fromValue === 'object' &&
        !Array.isArray(fromValue)
          ? fromValue.clientId
          : undefined;
      return was === undefined
        ? rule.clientId
        : typeof was === 'string'
          ? was
          : null;
    },
    rule.clientId,
  );
}

/**
 * Whether the row counted this member (T-2544a): the raise's own tests (`raiseSlab`), on what was true when the row was
 * written. A member that dropped before, had a job term then, or was another person's or month's was not in it.
 */
function countedIn(row: SlabRow, member: Member): boolean {
  const { rule, recipientId, createdAt: at } = row;
  if (!rule || personAt(member, rule.roleScope, at) !== recipientId) {
    return false;
  }
  const joinedOn = asOf(
    member.changes,
    at,
    (change) => change.fromDate,
    member.joiningDate,
  );
  if (!joinedOn || joinedOn < rule.activeFrom) return false;
  if (monthStartOf(fromDbDate(joinedOn)) !== fromDbDate(row.month)) {
    return false;
  }
  const { requirement } = member.submission;
  const clientId = ruleClientAt(rule, at);
  if (clientId !== null && clientId !== requirement.clientId) return false;
  const onTerm = asOf(
    requirement.payoutTermChanges.filter((c) => c.userId === recipientId),
    at,
    (change) => change.fromValue !== null,
    requirement.payoutTerms.some((term) => term.userId === recipientId),
  );
  return !onTerm && raisableAt(member, at);
}

/**
 * Whether the seat already had its incentive for this side on another joining when a row was raised at `at` (T-2545f):
 * then the row left this one out, though it was at Joined. The seat is as it was linked at that time.
 */
function paidElsewhereAt(
  seat: LinkedSeat,
  joiningId: string,
  side: IncentiveRoleScope,
  at: Date,
  members: ReadonlyMap<string, Member>,
): boolean {
  const since = seat.standingSince[side];
  const paidAt = (id: string) => {
    const day = since.get(id);
    return day !== undefined && day <= at;
  };
  const own = seat.joiningIds.indexOf(joiningId);
  /** Whether the seats from `from` to `to` were linked by then. */
  const linkedBy = (from: number, to: number) =>
    seat.joiningIds.slice(from + 1, to + 1).every((id) => {
      const closedAt = members.get(id)?.replacementFor?.closedAt;
      return closedAt != null && closedAt <= at;
    });
  return seat.joiningIds.some((id, index) => {
    if (index === own || !paidAt(id)) return false;
    return index < own
      ? linkedBy(index, own)
      : !paidAt(joiningId) && linkedBy(own, index);
  });
}

/**
 * The slab side of these linked seats (`loadLinkedSeats`, `loadReceiptSeats`), by the same keys. Three reads whatever the
 * page, none for a page without a linked seat.
 */
export async function loadSlabSeats(
  db: SlabSeatDb,
  linked: ReadonlyMap<string, LinkedSeat>,
): Promise<SlabSeats> {
  const seats = new Map<string, SlabSeat>();
  if (linked.size === 0) return seats;
  const all = [...linked.values()];
  const last = [...new Set(all.flatMap((s) => s.joiningIds.at(-1) ?? []))];
  const [members, filled] = await Promise.all([
    db.joining.findMany({
      where: { id: { in: [...new Set(all.flatMap((s) => s.joiningIds))] } },
      select: MEMBER_SELECT,
    }),
    db.joining.findMany({
      where: { AND: [{ id: { in: last } }, SLAB_RAISABLE] },
      select: { id: true },
    }),
  ]);
  const people = members.flatMap(({ submission: { owner } }) => [
    owner.id,
    owner.reportsToId,
    ...owner.userChanges.map((change) => change.fromReportsToId),
  ]);
  const days = members.flatMap((m) => [
    m.joiningDate,
    ...m.changes.map((change) => change.fromDate),
  ]);
  const months = days.flatMap((day) =>
    day ? [monthStartOf(fromDbDate(day))] : [],
  );
  const rows = await db.incentive.findMany({
    where: {
      kind: 'SLAB',
      joiningId: null,
      ...STANDING_INCENTIVE,
      recipientId: { in: [...new Set(people.flatMap((id) => id ?? []))] },
      month: { in: [...new Set(months)].map((month) => toDbDate(month)) },
    },
    select: SLAB_ROW_SELECT,
    orderBy: { createdAt: 'asc' },
  });
  const memberOf = new Map(members.map((member) => [member.id, member]));
  // The first row that counted someone of the seat has its money. A later row of another member's month never counted
  // that member, though it was at Joined then: the seat was taken.
  const holderOf = (
    linkedSeat: LinkedSeat,
    side: IncentiveRoleScope,
  ): { joiningId: string; rows: SlabRows } | null => {
    const inRow = (row: SlabRow, member: Member) =>
      countedIn(row, member) &&
      !paidElsewhereAt(linkedSeat, member.id, side, row.createdAt, memberOf);
    const seat = linkedSeat.joiningIds.flatMap((id) => memberOf.get(id) ?? []);
    const ofSide = rows.filter((row) => row.rule?.roleScope === side);
    for (const row of ofSide) {
      if (!seat.some((each) => inRow(row, each))) continue;
      // Rows of one sweep have one time: of those the earliest of the seat was the one counted.
      const together = ofSide.filter(
        (each) => each.createdAt.getTime() === row.createdAt.getTime(),
      );
      const member = seat.find((each) =>
        together.some((other) => inRow(other, each)),
      );
      if (!member) continue;
      return {
        joiningId: member.id,
        rows: ofSide.filter((each) => inRow(each, member)),
      };
    }
    return null;
  };
  const taken = new Set(filled.map(({ id }) => id));
  for (const [id, seat] of linked) {
    const recruiter = holderOf(seat, 'RECRUITER');
    const lead = holderOf(seat, 'TL');
    seats.set(id, {
      ...seat,
      slab: {
        RECRUITER: recruiter?.joiningId ?? null,
        TL: lead?.joiningId ?? null,
      },
      slabRows: { RECRUITER: recruiter?.rows ?? [], TL: lead?.rows ?? [] },
      filled: taken.has(seat.joiningIds.at(-1) ?? id),
    });
  }
  return seats;
}

/**
 * Whether a joining `SLAB_COUNTED` read counts in its month for this side. Not when another joining of the seat has the
 * side's incentive already, under any rule or job term (T-2545f, D-22544 line 3). When a standing row counted a joining of the
 * seat, only that one does, also after it was replaced, so what it was paid is not taken for someone recorded later;
 * else each one that can be raised now, as without a replacement. A replaced one stays only in a row that counted it: `paid`
 * is the person it would pay, and the rule when one is asked about.
 */
export function countsInSlab(
  seats: SlabSeats,
  joining: { id: string; joiningDate: Date } & Parameters<
    typeof droppedOutsidePeriod
  >[0],
  side: IncentiveRoleScope,
  paid: { recipientId: string; ruleId?: string },
): boolean {
  const seat = seats.get(joining.id);
  const holder = seat?.slab[side] ?? null;
  if (holder !== null && holder !== joining.id) return false;
  if (coveredByEarlier(seats, joining.id, side)) return false;
  if (
    holder === null &&
    !seat?.standing[side].has(joining.id) &&
    heldByLater(seats, joining.id, side) > 0
  ) {
    return false;
  }
  if (joining.submission.stage === 'JOINED' || droppedOutsidePeriod(joining)) {
    return true;
  }
  const month = monthStartOf(fromDbDate(joining.joiningDate));
  return (
    seat?.filled === true &&
    holder !== null &&
    seat.slabRows[side].some(
      (row) =>
        row.recipientId === paid.recipientId &&
        (paid.ruleId === undefined || row.ruleId === paid.ruleId) &&
        fromDbDate(row.month) === month,
    )
  );
}

/**
 * Whether a monthly slab that stands counted an earlier joining of the seat for this side: asked when a replacement is
 * linked, of it and of whoever took the seat after it, so what they have open per joining lapses (T-2545f).
 */
export async function loadLinkedSlabs(
  tx: SlabSeatDb & Pick<Prisma.TransactionClient, 'replacementCase'>,
  joiningId: string,
): Promise<(id: string, side: IncentiveRoleScope) => boolean> {
  const seats = await loadSlabSeats(tx, await loadLinkedSeats(tx, [joiningId]));
  const seat = seats.get(joiningId);
  return (id, side) => {
    const holder = seat?.slab[side] ?? null;
    return (
      seat !== undefined &&
      holder !== null &&
      seat.joiningIds.indexOf(holder) < seat.joiningIds.indexOf(id)
    );
  };
}
