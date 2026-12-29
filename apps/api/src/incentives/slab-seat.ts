import {
  fromDbDate,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { lockDropCases, MAX_SEAT_LINKS } from '../common/seat-chain.js';
import { anyOfSeatWhere } from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import {
  creatorCovers,
  PERSON_CHAIN,
  recipientOf,
  type RuleRow,
} from './incentive-price.js';
import {
  droppedOutsidePeriod,
  INCENTIVE_SIDES,
  lapseReplacementIncentives,
  liveInPlaceOf,
  onSide,
  originalIncentiveStands,
  SLAB_RAISABLE,
  SLAB_SEAT_REASON,
  STANDING_INCENTIVE,
} from './incentive-sync.js';
import {
  type LinkedSeat,
  loadLinkedSeats,
  REPLACED_JOINING,
  seatFrom,
} from './seat-earner.js';

/**
 * One seat counts once per side in monthly slabs (T-2544a, D-22550). A slab row is one per rule, person and month with no
 * `joiningId`, so which joinings it counted is worked out here from the logs, as they stood when the row was raised.
 * The raise sweep, its top-up, the closure-slab count, the slab label (`slab-membership.ts`) and the expected amounts all ask this file.
 */
type SlabSeatDb = Pick<Prisma.TransactionClient, 'incentive' | 'joining'>;

/** The standing rows that counted a joining. */
type SlabRows = readonly SlabRow[];

/** What says whom a slab rule covers. */
export type SlabCover = Pick<
  RuleRow,
  'id' | 'roleScope' | 'clientId' | 'activeFrom' | 'createdBy'
>;

/** Who may still earn per joining by side, unraised (`claimSeats`): since when its rule is there, null for a job term. */
export type Claims = Readonly<
  Record<IncentiveRoleScope, ReadonlyMap<string, readonly (Date | null)[]>>
>;

/** After every change in the logs: what is true now. */
const NOW = new Date(8.64e15);

/** A linked seat as the slabs read it: `slab` is set, the joining the seat's slab money stands on. */
export type SlabSeat = LinkedSeat & {
  slabRows: Readonly<Record<IncentiveRoleScope, SlabRows>>;
  /** Whether the one in the seat now is Joined, or dropped outside the period: a client owes the seat's fee. */
  filled: boolean;
  members: ReadonlyMap<string, Member>;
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
          ...PERSON_CHAIN,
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
  id: true,
  ruleId: true,
  recipientId: true,
  month: true,
  createdAt: true,
  rule: {
    select: {
      id: true,
      roleScope: true,
      clientId: true,
      activeFrom: true,
      createdBy: { select: { id: true, role: true, archivedAt: true } },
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

const clientOf = (member: Member) => member.submission.requirement.clientId;

/** Whether the job had a term for this person at `at`: a term takes the joining out of the slab. */
function onTermAt(member: Member, userId: string, at: Date): boolean {
  const { requirement } = member.submission;
  return asOf(
    requirement.payoutTermChanges.filter((c) => c.userId === userId),
    at,
    (change) => change.fromValue !== null,
    requirement.payoutTerms.some((term) => term.userId === userId),
  );
}

/**
 * Whether a slab rule runs beside the incentive this joining of the seat has, or claims, per joining (T-2544c, D-22552):
 * it covered the joining too (its client, start and person, and no job term), so a joining nobody replaced would earn
 * both and the seat still counts once in the slab. Someone archived since, the recruiter or who made the rule, changes nothing.
 */
function runsBeside(
  rule: Omit<SlabCover, 'id'>,
  seat: Pick<LinkedSeat, 'standingRows'>,
  member: Member | undefined,
  at: Date = NOW,
): boolean {
  if (!member) return false;
  const { roleScope: side } = rule;
  const { owner } = member.submission;
  const person = side === 'RECRUITER' ? owner : owner.reportsTo;
  if (!person) return false;
  const paid = seat.standingRows[side].get(member.id) ?? [];
  return (
    paid.every((row) => row.ruleId !== null) &&
    !onTermAt(member, personAt(member, side, at) ?? person.id, at) &&
    (rule.clientId === null || rule.clientId === clientOf(member)) &&
    rule.activeFrom <= member.joiningDate &&
    creatorCovers(
      { ...rule.createdBy, archivedAt: null },
      { reportsTo: null, ...person },
    )
  );
}

/** Whether the slab counts this joining before a later one of the seat in the same month: the seat counts once in it. */
function countsFirstIn(
  rule: Omit<SlabCover, 'id'>,
  seat: Pick<LinkedSeat, 'standingRows'>,
  member: Member | undefined,
  month: string,
  at: Date = NOW,
): boolean {
  if (!member || !raisableAt(member, at)) return false;
  const day = asOf(
    member.changes,
    at,
    (change) => change.fromDate,
    member.joiningDate,
  );
  return (
    day !== null &&
    monthStartOf(fromDbDate(day)) === month &&
    recipientOf(rule.roleScope, member.submission.owner) !== null &&
    runsBeside(rule, seat, member, at)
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
  const clientId = ruleClientAt(rule, at);
  if (clientId !== null && clientId !== clientOf(member)) return false;
  return !onTermAt(member, recipientId, at) && raisableAt(member, at);
}

/**
 * Whether a row left this joining out though it was at Joined (T-2545f, T-2544c), on the seat as it was linked when the
 * row was written: another joining had the side's incentive per joining, or claimed it, and the row's rule does not run
 * beside that; or an earlier one counted in the same month.
 */
function leftOutOf(
  row: SlabRow,
  seat: LinkedSeat,
  joiningId: string,
  members: ReadonlyMap<string, Member>,
  claims: Claims | undefined,
): boolean {
  const { rule, createdAt: at } = row;
  if (!rule) return false;
  const side = rule.roleScope;
  const rowsOf = (id: string) => seat.standingRows[side].get(id) ?? [];
  const paidAt = (id: string) => rowsOf(id).some((r) => r.createdAt <= at);
  /** At Joined then, with a rule or term that has paid it since or still will. */
  const claimedAt = (id: string) => {
    const member = members.get(id);
    if (!member || !raisableAt(member, at)) return false;
    const person = personAt(member, side, at);
    return [
      ...rowsOf(id).map((r) => (r.ruleId === null ? null : r.ruleCreatedAt)),
      ...(claims?.[side].get(id) ?? []),
    ].some((since) =>
      since === null
        ? person !== null && onTermAt(member, person, at)
        : since <= at,
    );
  };
  const own = seat.joiningIds.indexOf(joiningId);
  /** Whether the seats from `from` to `to` were linked by then. */
  const linkedBy = (from: number, to: number) =>
    seat.joiningIds.slice(from + 1, to + 1).every((id) => {
      const closedAt = members.get(id)?.replacementFor?.closedAt;
      return closedAt != null && closedAt <= at;
    });
  const month = fromDbDate(row.month);
  return seat.joiningIds.some((id, index) => {
    if (index === own) return false;
    const member = members.get(id);
    if (index > own) {
      return (
        paidAt(id) &&
        !paidAt(joiningId) &&
        linkedBy(own, index) &&
        !runsBeside(rule, seat, member, at)
      );
    }
    return (
      linkedBy(index, own) &&
      (((paidAt(id) || claimedAt(id)) && !runsBeside(rule, seat, member, at)) ||
        countsFirstIn(rule, seat, member, month, at))
    );
  });
}

/** The standing slab rows of anyone these joinings ever paid, in any month they were ever dated: those that may have counted one. */
function slabRowsNear(
  db: Pick<SlabSeatDb, 'incentive'>,
  members: readonly Member[],
): Promise<SlabRow[]> {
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
  return db.incentive.findMany({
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
}

/**
 * The slab side of these linked seats (`loadLinkedSeats`, `loadReceiptSeats`), by the same keys. Three reads whatever the
 * page, none for a page without a linked seat. `claims` are the unraised ones `claimSeats` found.
 */
export async function loadSlabSeats(
  db: SlabSeatDb,
  linked: ReadonlyMap<string, LinkedSeat>,
  claims?: Claims,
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
  const rows = await slabRowsNear(db, members);
  const memberOf = new Map(members.map((member) => [member.id, member]));
  // The first row that counted someone of the seat has its money. A later row of another member's month never counted
  // that member, though it was at Joined then: the seat was taken.
  const holderOf = (
    linkedSeat: LinkedSeat,
    side: IncentiveRoleScope,
  ): { joiningId: string; rows: SlabRows } | null => {
    const inRow = (row: SlabRow, member: Member) =>
      countedIn(row, member) &&
      !leftOutOf(row, linkedSeat, member.id, memberOf, claims);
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
      members: memberOf,
    });
  }
  return seats;
}

/**
 * The monthly slab rows that stand and counted one of a candidate's joinings (T-2138), as ids: a slab row has no
 * `joiningId`, so a `where` cannot find it. Each row is asked on what was true when it was written (`countedIn`); on a
 * filled seat only the joining the seat's slab money stands on has it (`settle`: `claimSeats`). It says nothing of who may
 * read a row: the caller adds `incentiveScope`. Bounded by one candidate's joinings.
 */
export async function slabIncentiveIdsOf(
  db: SlabSeatDb & Parameters<typeof loadLinkedSeats>[0],
  candidate: Prisma.CandidateWhereInput,
  settle: SettleSeats,
): Promise<string[]> {
  const members = await db.joining.findMany({
    where: { submission: { candidate } },
    select: MEMBER_SELECT,
  });
  if (members.length === 0) return [];
  const [rows, seats] = await Promise.all([
    slabRowsNear(db, members),
    loadLinkedSeats(
      db,
      members.map((member) => member.id),
    ).then(settle),
  ]);
  return rows
    .filter((row) =>
      members.some((member) => {
        const seat = seats.get(member.id);
        if (!seat) return countedIn(row, member);
        const side = row.rule?.roleScope;
        return (
          side !== undefined &&
          seat.slab[side] === member.id &&
          seat.slabRows[side].some((each) => each.id === row.id)
        );
      }),
    )
    .map((row) => row.id);
}

/**
 * Whether a joining `SLAB_COUNTED` read counts in its month under this slab rule, for the rule's side. When a standing row
 * counted a joining of the seat, only that one does, also after it was replaced, so what it was paid is not taken for
 * someone recorded later; else the one that can be raised now, the earlier of two in one month. Not when another joining
 * of the seat has the side's incentive per joining (T-2545f, D-22544 line 3), unless the slab runs beside that one
 * (`runsBeside`, T-2544c). A replaced one stays only in a row that counted it for `recipientId`.
 */
export function countsInSlab(
  seats: SlabSeats,
  joining: { id: string; joiningDate: Date } & Parameters<
    typeof droppedOutsidePeriod
  >[0],
  rule: SlabCover,
  recipientId: string,
): boolean {
  const seat = seats.get(joining.id);
  const raisable =
    joining.submission.stage === 'JOINED' || droppedOutsidePeriod(joining);
  if (!seat) return raisable;
  const side = rule.roleScope;
  const holder = seat.slab[side];
  if (holder !== null && holder !== joining.id) return false;
  const month = monthStartOf(fromDbDate(joining.joiningDate));
  const own = seat.joiningIds.indexOf(joining.id);
  const paid = seat.standing[side];
  const taken = seat.joiningIds.some((id, index) => {
    const member = seat.members.get(id);
    const has =
      index < own
        ? paid.has(id) || seat.claim[side] === id
        : index > own &&
          holder === null &&
          paid.has(id) &&
          !paid.has(joining.id);
    return (
      (has && !runsBeside(rule, seat, member)) ||
      (index < own &&
        holder === null &&
        countsFirstIn(rule, seat, member, month))
    );
  });
  if (taken) return false;
  if (raisable) return true;
  return (
    seat.filled &&
    holder !== null &&
    seat.slabRows[side].some(
      (row) =>
        row.recipientId === recipientId &&
        row.ruleId === rule.id &&
        fromDbDate(row.month) === month,
    )
  );
}

/**
 * Leaves each side of a seat one incentive after a link (T-2544, T-2545f, T-2544c), once `releaseIncentiveHold` has put
 * back what the drop took. Only open rows per joining lapse; what was paid stays, and so does a slab row, which others share.
 * - A slab that counted a later joining before it was linked leaves the earlier ones nothing, unless it runs beside theirs.
 * - The replacement, and in turn anyone who took the seat after it already, has none when an earlier joining's stands or
 *   a slab counted one. Per side: the Recruiter's never takes the Team Lead's.
 */
export async function settleSeatIncentives(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<void> {
  const seats = await loadSlabSeats(
    tx,
    await loadLinkedSeats(tx, [replacementJoiningId]),
  );
  const seat = seats.get(replacementJoiningId);
  const placeOf = (id: string | null | undefined) =>
    id ? (seat?.joiningIds.indexOf(id) ?? -1) : -1;
  if (seat) {
    for (const side of INCENTIVE_SIDES) {
      for (const id of seat.joiningIds.slice(
        0,
        Math.max(placeOf(seat.slab[side]), 0),
      )) {
        const beside = seat.slabRows[side].every(
          ({ rule }) => rule && runsBeside(rule, seat, seat.members.get(id)),
        );
        if (beside) continue;
        await lapseReplacementIncentives(
          tx,
          id,
          userId,
          side,
          SLAB_SEAT_REASON,
        );
      }
    }
  }
  for (const id of await seatFrom(tx, replacementJoiningId)) {
    for (const side of INCENTIVE_SIDES) {
      const slab = placeOf(seat?.slab[side]);
      if (await originalIncentiveStands(tx, id, side)) {
        await lapseReplacementIncentives(tx, id, userId, side);
      } else if (slab >= 0 && slab < placeOf(id)) {
        await lapseReplacementIncentives(
          tx,
          id,
          userId,
          side,
          SLAB_SEAT_REASON,
        );
      }
    }
  }
}

/** The note of an incentive that comes back when the slab row that took its place is rejected or cancelled (T-2552a). */
export const SLAB_GONE_NOTE =
  'The monthly slab that counted this position was rejected or cancelled, so this incentive is restored.';

/** A seat whose incentive came back: who is in it now, and those before them, nearest first. */
export type RestoredSeat = { latest: string; earlier: string[] };

/**
 * Puts back what a link lapsed on an earlier joining because this slab row counted a later one (`settleSeatIncentives`,
 * T-2544c), once the row is rejected or cancelled (T-2552a, D-22552 line 14): a replaced joining is never raised again by
 * the sweep, so without this the seat would earn nothing. Per seat only the earliest such joining gets its rows back, as
 * `PENDING`, and none does while another slab row that does not run beside it, or another joining's own incentive, stands.
 * A lapsed row of the replacement itself is left to the sweep. Returns the seats, for the drop rule of whoever is in them.
 */
export async function restoreAfterSlab(
  tx: Prisma.TransactionClient,
  slab: { recipientId: string; month: Date; side: IncentiveRoleScope },
  userId: string,
): Promise<RestoredSeat[]> {
  const { recipientId, month, side } = slab;
  const inMonth = {
    gte: month,
    lte: toDbDate(monthEndOf(fromDbDate(month))),
  };
  /** A joining the row can have counted; the seat's own reads below decide, this only narrows. */
  const counted: Prisma.JoiningWhereInput = {
    OR: [
      { joiningDate: inMonth },
      { changes: { some: { fromDate: inMonth } } },
    ],
    submission: {
      owner:
        side === 'RECRUITER'
          ? { id: recipientId }
          : {
              OR: [
                { reportsToId: recipientId },
                { userChanges: { some: { fromReportsToId: recipientId } } },
              ],
            },
    },
  };
  const rows = await tx.incentive.findMany({
    where: {
      status: 'LAPSED',
      reason: SLAB_SEAT_REASON,
      // Not the ones a link only closed for good, which had lapsed before for a reason of their own.
      events: { some: { kind: 'LAPSED', note: SLAB_SEAT_REASON } },
      ...onSide(side),
      joining: {
        AND: [
          { replacementCases: { some: { status: 'FULFILLED' } } },
          anyOfSeatWhere(counted, MAX_SEAT_LINKS),
        ],
      },
    },
    select: {
      id: true,
      joiningId: true,
      ruleId: true,
      recipientId: true,
      receiptOn: true,
      topUpSeq: true,
    },
    orderBy: { code: 'asc' },
  });
  const ids = [...new Set(rows.flatMap((row) => row.joiningId ?? []))];
  if (ids.length === 0) return [];
  const read = async () => loadSlabSeats(tx, await loadLinkedSeats(tx, ids));
  await lockSeats(tx, await read());
  const seats = await read();
  const restored = new Map<string, RestoredSeat>();
  const placed = ids
    .flatMap((id) => {
      const seat = seats.get(id);
      return seat ? [{ id, seat, place: seat.joiningIds.indexOf(id) }] : [];
    })
    .sort((a, b) => a.place - b.place);
  for (const { id, seat } of placed) {
    const latest = seat.joiningIds.at(-1) ?? id;
    if (restored.has(latest)) continue;
    const own = rows.filter((each) => each.joiningId === id);
    // A job term takes the joining out of the slab, also a term that is gone since: only its lapsed row still says so.
    const onTerm = own.some((each) => each.ruleId === null);
    const slabStands = !seat.slabRows[side].every(
      ({ rule }) =>
        !onTerm && rule && runsBeside(rule, seat, seat.members.get(id)),
    );
    const otherStands = [...seat.standing[side]].some((each) => each !== id);
    if (slabStands || otherStands) continue;
    for (const row of own) {
      if (await liveInPlaceOf(tx, row)) continue;
      const { count } = await tx.incentive.updateMany({
        where: { id: row.id, status: 'LAPSED', reason: SLAB_SEAT_REASON },
        data: {
          status: 'PENDING',
          reason: null,
          approvedAt: null,
          approvedById: null,
        },
      });
      if (count === 0) continue;
      await tx.incentiveEvent.create({
        data: {
          incentiveId: row.id,
          kind: 'RELEASED',
          fromStatus: 'LAPSED',
          toStatus: 'PENDING',
          note: SLAB_GONE_NOTE,
          byId: userId,
        },
        select: { id: true },
      });
      restored.set(latest, {
        latest,
        earlier: seat.joiningIds.slice(0, -1).reverse(),
      });
    }
  }
  return [...restored.values()];
}

/**
 * Locks whoever is in these seats now and their replacement cases, in the order of a drop, a return and a link (D-22546),
 * so one of those at the same moment is seen by the read that follows, or waits and sees what came back (T-2552a).
 */
async function lockSeats(
  tx: Prisma.TransactionClient,
  seats: SlabSeats,
): Promise<void> {
  const latest = [
    ...new Set([...seats.values()].flatMap((s) => s.joiningIds.at(-1) ?? [])),
  ];
  const held = await tx.joining.findMany({
    where: { id: { in: latest } },
    select: { submissionId: true },
    orderBy: { submissionId: 'asc' },
  });
  for (const { submissionId } of held) {
    // Row lock: Prisma can't express it.
    await tx.$queryRaw`SELECT "id" FROM "submissions" WHERE "id" = ${submissionId} FOR NO KEY UPDATE`;
  }
  for (const { submissionId } of held) await lockDropCases(tx, submissionId);
}
