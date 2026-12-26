import { fromDbDate, monthStartOf, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import {
  droppedOutsidePeriod,
  SLAB_RAISABLE,
  STANDING_INCENTIVE,
} from './incentive-sync.js';
import { type LinkedSeat, REPLACED_JOINING } from './seat-earner.js';

/**
 * One seat counts once per side in monthly slabs (T-2544a, D-22550). A slab row is one per rule, person and month with no
 * `joiningId`, so which joinings it counted is worked out here from the logs, as they stood when the row was raised.
 * The raise sweep, its top-up, the closure-slab count, the slab label (`slab-membership.ts`) and the expected amounts all ask this file.
 */
type SlabSeatDb = Pick<Prisma.TransactionClient, 'incentive' | 'joining'>;

/** The joining a seat's slab money stands on, and the standing rows that counted it. */
type SlabHolder = {
  joiningId: string;
  rows: readonly Pick<SlabRow, 'ruleId' | 'recipientId' | 'month'>[];
};

/** A linked seat as the slabs read it. */
export type SlabSeat = {
  joiningIds: readonly string[];
  /** Per side, the joining the seat's slab money stands on; null when no slab row that stands counted one of the seat. */
  holder: Readonly<Record<IncentiveRoleScope, SlabHolder | null>>;
  /** Whether the one in the seat now is Joined, or dropped outside the period: a client owes the seat's fee. */
  filled: boolean;
};

export type SlabSeats = ReadonlyMap<string, SlabSeat>;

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
    joiningIds: readonly string[],
    side: IncentiveRoleScope,
  ): SlabHolder | null => {
    const seat = joiningIds.flatMap((id) => memberOf.get(id) ?? []);
    const ofSide = rows.filter((row) => row.rule?.roleScope === side);
    for (const row of ofSide) {
      if (!seat.some((each) => countedIn(row, each))) continue;
      // Rows of one sweep have one time: of those the earliest of the seat was the one counted.
      const together = ofSide.filter(
        (each) => each.createdAt.getTime() === row.createdAt.getTime(),
      );
      const member = seat.find((each) =>
        together.some((other) => countedIn(other, each)),
      );
      if (!member) continue;
      return {
        joiningId: member.id,
        rows: ofSide.filter((each) => countedIn(each, member)),
      };
    }
    return null;
  };
  const taken = new Set(filled.map(({ id }) => id));
  for (const [id, { joiningIds }] of linked) {
    seats.set(id, {
      joiningIds,
      holder: {
        RECRUITER: holderOf(joiningIds, 'RECRUITER'),
        TL: holderOf(joiningIds, 'TL'),
      },
      filled: taken.has(joiningIds.at(-1) ?? id),
    });
  }
  return seats;
}

/**
 * Whether a joining `SLAB_COUNTED` read counts in its month for this side. When a standing row counted a joining of the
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
  const holder = seat?.holder[side] ?? null;
  if (holder !== null && holder.joiningId !== joining.id) return false;
  if (joining.submission.stage === 'JOINED' || droppedOutsidePeriod(joining)) {
    return true;
  }
  const month = monthStartOf(fromDbDate(joining.joiningDate));
  return (
    seat?.filled === true &&
    holder !== null &&
    holder.rows.some(
      (row) =>
        row.recipientId === paid.recipientId &&
        (paid.ruleId === undefined || row.ruleId === paid.ruleId) &&
        fromDbDate(row.month) === month,
    )
  );
}

/** Whether a slab that stands counted an earlier joining of the seat for this side: a later one is not paid per joining either. */
export function coveredByEarlierSlab(
  seats: SlabSeats,
  joiningId: string,
  side: IncentiveRoleScope,
): boolean {
  const seat = seats.get(joiningId);
  const holder = seat?.holder[side];
  return (
    seat !== undefined &&
    !!holder &&
    seat.joiningIds.indexOf(holder.joiningId) <
      seat.joiningIds.indexOf(joiningId)
  );
}
