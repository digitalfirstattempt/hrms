import {
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  droppedIncentiveKeptPaise,
  isTeamLead,
  type ClientDropPayoutRule,
  type Role,
  type Stage,
} from '@fa/shared';
import { daysBetween } from '../common/date-only.js';
import {
  EVER_JOINED_SUBMISSION,
  JOINED_JOINING,
} from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  MAX_SEAT_LINKS,
  earlierSeatJoinings,
  walkSeat,
} from '../common/seat-chain.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRoleScope } from '../generated/prisma/enums.js';
import { formatRupees } from '../payments/rupees.js';

/**
 * The note of a replacement case cancelled because a drop-day correction moved the drop outside the replacement period
 * (the payout audit), and of the events that lift the drop's hold and rule then. A case with this note never was a drop
 * inside the period: `DROPPED_PAYABLE_JOINING` and `DROPPED_OUTSIDE_PERIOD_JOINING` read it so.
 */
export const DROP_DAY_OUTSIDE_NOTE =
  'The drop day was corrected to a day outside the replacement period, so no replacement is owed and the drop hold and rule are lifted.';

/** Why an incentive lapses when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** Why an incentive is held when its candidate is dropped (T-1748, FLOW-048); the replacement joining or a return to Joined lifts it. */
export const DROP_HOLD_REASON =
  'The candidate was dropped. The incentive is held until a replacement joins.';

/** Why the incentive of a replacement who takes a held seat lapses (T-1747, FLOW-048): the original incentive stands. */
export const REPLACEMENT_SEAT_REASON =
  'This joining replaces a dropped candidate whose held incentive was restored, so the seat earns one incentive.';

/** Why an incentive per joining lapses when a monthly slab counted another joining of its seat (T-2545f, T-2544c, D-22552). */
export const SLAB_SEAT_REASON =
  'A monthly slab already pays another joining of this seat, so the seat earns one incentive.';

/** Why the original incentive of a seat ends when a replacement is linked that was already paid the full amount (T-2544, D-22544). */
export const SEAT_PAID_REASON =
  'Another joining of this seat was already paid the full amount, so this incentive does not come back: one seat pays one full amount.';

/** The 409 sentence when an incentive changed while the caller was acting on it. */
export const INCENTIVE_CHANGED =
  'This incentive was just changed by someone else. Refresh and try again.';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  /** The person who moved the candidate; the audit row's `byId`. */
  userId: string;
};

/**
 * The incentive side of a stage move (T-783, D-119; hold T-1748, Excel FLOW-048), called by `changeStage` in the
 * move's own transaction. Moving a candidate from Joined to any stage but Dropped lapses the per-joining incentives of
 * that joining that are still `PENDING` or `APPROVED`. A drop is not decided here: the hold follows the replacement case
 * (`onDropAfterJoining` calls `holdDroppedIncentives` only when a case is open for the drop, the same source as the
 * vendor payout's hold), so a drop no case can open for leaves them payable. A move to Joined from any stage
 * lifts the hold and undoes the drop rule: the way back can go through the earlier stages (T-2547), and a first joining
 * has neither. Each is a guarded update on the status read, so one paid at the same moment stays paid (the move never fails
 * for it). A `PAID` incentive stays; recovery is outside the system. A slab incentive is a month's total and is not
 * touched (cancel it by hand). Every other move does nothing.
 */
export async function lapseIncentives(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.from !== 'JOINED' && move.to === 'JOINED') {
    await releaseIncentiveHold(
      tx,
      { submissionId: move.submissionId },
      move.userId,
    );
    return;
  }
  if (move.from !== 'JOINED' || move.to === 'JOINED') return;
  if (move.to === 'DROPPED') return;
  const open = await tx.incentive.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      joining: { submissionId: move.submissionId },
    },
    select: { id: true, status: true },
  });
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: 'LAPSED',
        reason: LEFT_JOINED_REASON,
        heldAt: null,
        holdReason: null,
      },
    });
    if (count === 0) continue;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'LAPSED',
        fromStatus: row.status,
        toStatus: 'LAPSED',
        note: LEFT_JOINED_REASON,
        byId: move.userId,
      },
      select: { id: true },
    });
  }
}

/**
 * Holds the per-joining incentives of a dropped joining (T-1748, FLOW-048) that are still `PENDING` or `APPROVED` and
 * not held: they go to `PENDING` with the drop's hold (an approval ends, so it is approved again after the release) and
 * one HELD event each. Called only by `onDropAfterJoining` when a replacement case is open for the drop, beside the vendor
 * payout's `holdDroppedPayout`, so a replacement joining (or a return to Joined) can always lift it. With `earlier` (the
 * joinings that held the seat before, T-2546) the seat's open incentives that stand on them are held too, less what an
 * earlier drop settled (`settledBefore`). A row the rule has cut is payable at the cut, so it is never held (T-2546). Guarded on the status read. Returns how many it held.
 */
export async function holdDroppedIncentives(
  tx: Prisma.TransactionClient,
  joiningId: string,
  userId: string,
  earlier: readonly string[] = [],
): Promise<number> {
  const open = await tx.incentive.findMany({
    where: {
      ...(earlier.length > 0
        ? {
            joiningId: { in: [joiningId, ...earlier] },
            NOT: await settledBefore(tx, joiningId, earlier),
          }
        : { joiningId }),
      status: { in: ['PENDING', 'APPROVED'] },
      heldAt: null,
      amountBeforeDropPaise: null,
    },
    select: { id: true, status: true },
  });
  let held = 0;
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status, heldAt: null },
      data: {
        status: 'PENDING',
        approvedAt: null,
        approvedById: null,
        heldAt: new Date(),
        holdReason: DROP_HOLD_REASON,
      },
    });
    if (count === 0) continue;
    held += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'HELD',
        fromStatus: row.status,
        toStatus: 'PENDING',
        note: DROP_HOLD_REASON,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return held;
}

/**
 * The incentives of a seat's earlier joinings that an earlier drop settled before this joining took the seat (T-2546,
 * D-22546): cut by the drop rule and paid at the cut. That share belongs to the person who served it, so the drop of
 * whoever came after neither holds nor cuts it, also when its payment was reversed since. What was paid after this joining
 * took the seat is not settled: the person now dropping served it.
 */
async function settledBefore(
  tx: Prisma.TransactionClient,
  joiningId: string,
  earlier: readonly string[],
): Promise<Prisma.IncentiveWhereInput> {
  const link = await tx.replacementCase.findFirst({
    where: { replacementJoiningId: joiningId, status: 'FULFILLED' },
    select: { closedAt: true },
  });
  // Never null on a FULFILLED case; without the day nothing can be told apart, so nothing is taken as settled.
  if (!link?.closedAt) return { id: { in: [] } };
  return {
    joiningId: { in: [...earlier] },
    AND: [
      { events: { some: { kind: 'REDUCED' } } },
      { events: { some: { kind: 'PAID', createdAt: { lt: link.closedAt } } } },
    ],
  };
}

/** Why an incentive lapses under a client's Zero drop payout rule (T-2367, D-22367). */
export const DROP_RULE_LAPSE_REASON =
  "The candidate dropped inside the replacement period and the client's drop payout rule is Zero.";

/** What the drop payout rule did to each open incentive of the joining. */
export type DropIncentiveOutcome = {
  lapsed: number;
  reduced: number;
  /** Rows whose drop hold was lifted whole: `FULL` (T-2367aa), or a `PRO_RATA` cut of nothing (T-2546). */
  released: number;
};

/** The note of the event that lifts the drop hold under a client's Full drop payout rule (T-2367aa, D-22367a). */
export const DROP_RULE_FULL_RELEASED_NOTE =
  "The client's drop payout rule is Full, so the client pays in full despite the drop and the incentive is payable now.";

/** The note of the event that lifts the drop hold when a Pro rata drop takes nothing off (T-2546, D-22546). */
export const DROP_RULE_KEPT_WHOLE_NOTE =
  "The client's drop payout rule takes nothing off on this drop day, so the whole incentive is kept and is payable now.";

/**
 * The incentive side of a client's drop payout rule (T-2367, D-22367, Owner answer 2026-11-26), in the drop's
 * transaction, on a drop after joining inside the replacement period: each per-joining incentive of the joining still
 * `PENDING` or `APPROVED` keeps `droppedIncentiveKeptPaise` (the vendor's pro-rata formula over the clause's days):
 * `ZERO` lapses it, `PRO_RATA` cuts it to the share served (a `REDUCED` event, the old amount kept in
 * `amountBeforeDropPaise`; a cut to nothing lapses it) and lifts the drop's hold so it can be approved and paid at that
 * amount (a drop on the last day takes nothing off: the hold is lifted with a `RELEASED` event, T-2546), `FULL` keeps the whole and lifts the drop's hold (a `RELEASED` event), so it is approved and paid at once
 * (T-2367aa, D-22367a, Owner answer 2026-11-26: the client pays in full despite the drop). Like the vendor liability the
 * rule proposes, a `ZERO` or `PRO_RATA` change is undone when a replacement joins or the candidate is back at Joined
 * (`releaseIncentiveHold`); after `FULL` there is nothing held or cut, so that finds nothing. A `PAID` incentive stays
 * (recovery is outside the system, D-119). Each write is guarded on the status and amount (or hold) read, so a row
 * changed meanwhile is left alone. Nothing is raised here: a joining not yet matured at the
 * drop is raised by the sweep once it matures, under the same rule (`DROPPED_PAYABLE_JOINING`, `raisedDropAmountPaise`,
 * T-2367a). An incentive paid in part (a paid row and its rest on the next `topUpSeq`) is cut as one: what the rule keeps
 * of the whole, less what is paid, is left open (`keptOfOpenRows`, T-2544).
 *
 * `earlier` are the joinings that held the seat before this one (T-2546, D-22546). The seat's incentive can stand on one of
 * them, so its open rows get the rule too, on the days and the period of the person who dropped (`seatCuts`).
 */
export async function applyDropIncentiveRule(
  tx: Prisma.TransactionClient,
  input: {
    rule: ClientDropPayoutRule;
    joiningId: string;
    joiningDay: string;
    dropDay: string;
    replacementDays: number;
    userId: string;
    earlier?: readonly string[];
  },
): Promise<DropIncentiveOutcome> {
  const outcome: DropIncentiveOutcome = { lapsed: 0, reduced: 0, released: 0 };
  const earlier = input.earlier ?? [];
  if (input.rule === 'FULL') {
    for (const joiningId of [input.joiningId, ...earlier]) {
      outcome.released += await releaseFullRuleHold(
        tx,
        joiningId,
        input.userId,
      );
    }
    return outcome;
  }
  const daysServed = dropDaysServed(input.joiningDay, input.dropDay);
  const rows = await tx.incentive.findMany({
    where: {
      joiningId: input.joiningId,
      OR: [
        {
          status: { in: ['PENDING', 'APPROVED'] },
          // A row the rule already cut keeps that cut: never cut twice (a re-drop, a drop-day correction).
          amountBeforeDropPaise: null,
        },
        // Read only to count what is already paid of the same incentive.
        { status: 'PAID' },
      ],
    },
    select: CUT_SELECT,
    orderBy: { code: 'asc' },
  });
  const keep = (wholePaise: number) =>
    droppedIncentiveKeptPaise(
      input.rule,
      wholePaise,
      daysServed,
      input.replacementDays,
    );
  const cuts = [
    ...keptOfOpenRows(rows, keep).map((cut) => ({ ...cut, ofSeat: false })),
    ...(earlier.length > 0
      ? await seatCuts(tx, input.joiningId, earlier, keep)
      : []),
  ];
  for (const { row, kept, paidPaise, wholePaise, ofSeat } of cuts) {
    const paidPart = paidPaise > 0 ? { paidPaise, wholePaise } : undefined;
    if (kept === row.amountPaise) {
      // Nothing is taken off, so nothing is left to wait for: the drop's hold goes (T-2546).
      if (
        row.holdReason === DROP_HOLD_REASON &&
        (await liftDropHold(
          tx,
          row.id,
          DROP_RULE_KEPT_WHOLE_NOTE,
          input.userId,
        ))
      ) {
        outcome.released += 1;
      }
      continue;
    }
    const guard = {
      id: row.id,
      status: row.status,
      amountPaise: row.amountPaise,
    };
    if (kept <= 0) {
      const { count } = await tx.incentive.updateMany({
        where: guard,
        data: {
          status: 'LAPSED',
          reason: DROP_RULE_LAPSE_REASON,
          heldAt: null,
          holdReason: null,
        },
      });
      if (count === 0) continue;
      outcome.lapsed += 1;
      await tx.incentiveEvent.create({
        data: {
          incentiveId: row.id,
          kind: 'LAPSED',
          fromStatus: row.status,
          toStatus: 'LAPSED',
          note:
            paidPart && input.rule === 'PRO_RATA'
              ? droppedIncentiveNote(
                  input.rule,
                  row.amountPaise,
                  0,
                  daysServed,
                  input.replacementDays,
                  paidPart,
                  ofSeat,
                )
              : ofSeat
                ? SEAT_DROP_RULE_LAPSE_NOTE
                : DROP_RULE_LAPSE_REASON,
          byId: input.userId,
        },
        select: { id: true },
      });
      continue;
    }
    const dropHeld = row.holdReason === DROP_HOLD_REASON;
    const { count } = await tx.incentive.updateMany({
      where: guard,
      data: {
        amountPaise: kept,
        // Kept so a replacement joining or a return to Joined can put the amount back (`restoreDropRuleIncentives`).
        amountBeforeDropPaise: row.amountPaise,
        ...(dropHeld && { heldAt: null, holdReason: null }),
      },
    });
    if (count === 0) continue;
    outcome.reduced += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'REDUCED',
        fromStatus: row.status,
        toStatus: row.status,
        note: droppedIncentiveNote(
          input.rule,
          row.amountPaise,
          kept,
          daysServed,
          input.replacementDays,
          paidPart,
          ofSeat,
        ),
        byId: input.userId,
      },
      select: { id: true },
    });
  }
  return outcome;
}

/** The LAPSED event's note on an incentive that stands on an earlier joining of the seat (T-2546). */
export const SEAT_DROP_RULE_LAPSE_NOTE =
  "The replacement for this candidate dropped inside the replacement period and the client's drop payout rule is Zero.";

/** What the drop rule reads of an incentive. */
const CUT_SELECT = {
  id: true,
  status: true,
  amountPaise: true,
  holdReason: true,
  ruleId: true,
  recipientId: true,
  receiptOn: true,
} satisfies Prisma.IncentiveSelect;

/**
 * What the seat's open incentives that stand on its earlier joinings keep when the person now in the seat drops (T-2546,
 * D-22546). The same groups as a first drop (`keptOfOpenRows`), without what an earlier drop settled (`settledBefore`).
 * What another joining of the seat was paid on that side (the person who dropped, or anyone between them and the one the
 * open rows stand on), whoever was paid and under any rule, is part of the same amount: it counts as paid, and what the
 * rule would take back of it comes off the open rows, each paisa once.
 */
async function seatCuts(
  tx: Prisma.TransactionClient,
  joiningId: string,
  earlier: readonly string[],
  keep: (wholePaise: number) => number,
) {
  const rows = await tx.incentive.findMany({
    where: {
      joiningId: { in: [joiningId, ...earlier] },
      NOT: await settledBefore(tx, joiningId, earlier),
      OR: [
        {
          status: { in: ['PENDING', 'APPROVED'] },
          amountBeforeDropPaise: null,
        },
        { status: 'PAID' },
      ],
    },
    select: { ...CUT_SELECT, joiningId: true, ...SIDE_SELECT },
    orderBy: { code: 'asc' },
  });
  return INCENTIVE_SIDES.flatMap((side) => {
    const ofSide = rows.filter((row) => sideOfIncentive(row) === side);
    // The person's own open rows are cut on their own (`applyDropIncentiveRule`); these stand before them.
    const standsOn = new Set(
      ofSide
        .filter((row) => row.status !== 'PAID' && row.joiningId !== joiningId)
        .map((row) => row.joiningId),
    );
    const paidElsewhere = ofSide
      .filter((row) => row.status === 'PAID' && !standsOn.has(row.joiningId))
      .reduce((sum, row) => sum + row.amountPaise, 0);
    return keptOfOpenRows(
      ofSide.filter((row) => standsOn.has(row.joiningId)),
      keep,
      paidElsewhere,
    ).map((cut) => ({ ...cut, ofSeat: true }));
  });
}

/**
 * What each open row keeps when the drop rule cuts an incentive (T-2544, D-22544). Rows of one person, rule and receipt
 * day are one incentive: `keep` is asked for the whole (paid plus open), what is paid is taken off, never below zero, and
 * the open rows share the rest by their amounts, the last one taking the odd paisa. `paidElsewhere` is paid on another
 * joining for the same rows (T-2546): the first group counts it as its own, and what is paid over its keep goes on to the
 * next group.
 */
function keptOfOpenRows<
  Row extends {
    status: string;
    amountPaise: number;
    ruleId: string | null;
    recipientId: string;
    receiptOn: Date | null;
  },
>(
  rows: readonly Row[],
  keep: (wholePaise: number) => number,
  paidElsewhere = 0,
): { row: Row; kept: number; paidPaise: number; wholePaise: number }[] {
  const groups = new Map<string, { paidPaise: number; open: Row[] }>();
  for (const row of rows) {
    const key = [
      row.ruleId,
      row.recipientId,
      row.receiptOn?.getTime() ?? null,
    ].join('|');
    const group = groups.get(key) ?? { paidPaise: 0, open: [] };
    if (row.status === 'PAID') group.paidPaise += row.amountPaise;
    else group.open.push(row);
    groups.set(key, group);
  }
  let elsewhere = paidElsewhere;
  let over = 0;
  return [...groups.values()].flatMap((group) => {
    const { open } = group;
    let openPaise = open.reduce((sum, row) => sum + row.amountPaise, 0);
    if (openPaise === 0) return [];
    const paidPaise = group.paidPaise + elsewhere;
    const wholePaise = paidPaise + openPaise;
    // Below 0: more was paid than the rule keeps. Only the part paid elsewhere can come off another group.
    const due = keep(wholePaise) - paidPaise - over;
    let left = Math.min(openPaise, Math.max(0, due));
    over = Math.min(elsewhere + over, Math.max(0, -due));
    elsewhere = 0;
    return open.map((row) => {
      // BigInt: the product of two amounts in paise can pass what a number holds exactly.
      const kept = Number(
        (BigInt(left) * BigInt(row.amountPaise)) / BigInt(openPaise),
      );
      left -= kept;
      openPaise -= row.amountPaise;
      return { row, kept, paidPaise, wholePaise };
    });
  });
}

/**
 * Lifts the drop's hold on the joining's incentives under a client's Full drop payout rule (T-2367aa, D-22367a): only a
 * `PENDING` row held with `DROP_HOLD_REASON` (the hold `lapseIncentives` put on it earlier in the drop's transaction).
 * The approval the hold ended stays cleared, so the row goes through the normal approve and pay path. A hold with another
 * reason and a paid row stay. Guarded on the status and hold reason; one `RELEASED` event per lifted row.
 */
async function releaseFullRuleHold(
  tx: Prisma.TransactionClient,
  joiningId: string,
  userId: string,
): Promise<number> {
  const held = await tx.incentive.findMany({
    where: {
      joiningId,
      status: 'PENDING',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    },
    select: { id: true },
  });
  let released = 0;
  for (const { id } of held) {
    if (await liftDropHold(tx, id, DROP_RULE_FULL_RELEASED_NOTE, userId)) {
      released += 1;
    }
  }
  return released;
}

/** Lifts the drop's hold on one `PENDING` incentive at its amount, with a `RELEASED` event; false when it changed meanwhile. */
async function liftDropHold(
  tx: Prisma.TransactionClient,
  id: string,
  note: string,
  userId: string,
): Promise<boolean> {
  const { count } = await tx.incentive.updateMany({
    where: { id, status: 'PENDING', holdReason: DROP_HOLD_REASON },
    data: { heldAt: null, holdReason: null },
  });
  if (count === 0) return false;
  await tx.incentiveEvent.create({
    data: {
      incentiveId: id,
      kind: 'RELEASED',
      fromStatus: 'PENDING',
      toStatus: 'PENDING',
      note,
      byId: userId,
    },
    select: { id: true },
  });
  return true;
}

/** The days of the replacement period a dropped joining served: joining day to drop day, never below 0 (T-2367). */
export function dropDaysServed(joiningDay: string, dropDay: string): number {
  return Math.max(0, daysBetween(joiningDay, dropDay));
}

/**
 * What the raise sweep writes for a joining dropped inside the replacement period before its incentive was raised
 * (T-2367a, D-22367, Owner answer 2026-11-26): the amount the client's drop payout rule keeps of the full incentive,
 * by the one pro-rata formula `applyDropIncentiveRule` cuts with (`droppedIncentiveKeptPaise`, paise half up on the part
 * taken off). `ZERO` keeps 0, `PRO_RATA` the share served, `FULL` the whole.
 */
export function raisedDropAmountPaise(
  rule: ClientDropPayoutRule,
  amountPaise: number,
  joiningDay: string,
  dropDay: string,
  replacementDays: number,
): number {
  return droppedIncentiveKeptPaise(
    rule,
    amountPaise,
    dropDaysServed(joiningDay, dropDay),
    replacementDays,
  );
}

/**
 * The `REDUCED` event's note: what it was, what is kept and why; `paid` when a part of the incentive was already paid,
 * `ofSeat` when it stands on an earlier joining and the replacement is the one who dropped (T-2546).
 */
export function droppedIncentiveNote(
  rule: ClientDropPayoutRule,
  fromPaise: number,
  toPaise: number,
  daysServed: number,
  periodDays: number,
  paid?: { paidPaise: number; wholePaise: number },
  ofSeat = false,
): string {
  const already = paid
    ? ` ${formatRupees(paid.paidPaise)} of ${formatRupees(paid.wholePaise)} was already paid.`
    : '';
  return `${formatRupees(fromPaise)} cut to ${formatRupees(toPaise)}: ${ofSeat ? 'the replacement ' : ''}dropped on day ${daysServed} of the ${periodDays}-day replacement period, client's drop payout rule ${CLIENT_DROP_PAYOUT_RULE_LABEL[rule].toLowerCase()}.${already}`;
}

/** The note of an original incentive lowered by what other joinings of its seat were already paid (T-2544, D-22544). */
export function seatPaidNote(fromPaise: number, toPaise: number): string {
  return `${formatRupees(fromPaise - toPaise)} of this ${formatRupees(fromPaise)} was already paid on another joining of the seat, so ${toPaise > 0 ? `${formatRupees(toPaise)} is` : 'nothing is'} left: one seat pays one full amount.`;
}

/** What other joinings of a seat were already paid and is still to be taken off, per side. */
type SeatPaid = Record<IncentiveRoleScope, number>;

/** The columns `sideOfIncentive` reads. */
const SIDE_SELECT = {
  rule: { select: { roleScope: true } },
  recipient: { select: { role: true } },
} satisfies Prisma.IncentiveSelect;

type SideRow = Parameters<typeof sideOfIncentive>[0];

/**
 * What the joinings before and after one were paid, per side, and what it was paid itself since it took the seat (T-2546):
 * the link lowered the earlier rows by what it was paid before.
 */
type SeatPaidAround = { earlier: SeatPaid; later: SeatPaid; own: SeatPaid };

/**
 * The joinings that held the seat before this one, nearest first, and what the other joinings of the seat have been paid,
 * per side (T-2544, D-22544), or null when that is nothing. The whole
 * chain counts, before and after this joining (one read per link, at most `MAX_SEAT_LINKS`). Their incentives are locked
 * first (Prisma can't express FOR UPDATE), so none can be paid between this count and the end of the transaction.
 */
async function seatAround(
  tx: Prisma.TransactionClient,
  joiningId: string,
): Promise<{ earlier: string[]; paid: SeatPaidAround | null }> {
  const replaced = new Map<string, string>();
  let tookSeatAt: Date | null = null;
  const known = new Set([joiningId]);
  let frontier = [joiningId];
  for (let link = 0; link < MAX_SEAT_LINKS && frontier.length > 0; link += 1) {
    const cases = await tx.replacementCase.findMany({
      where: {
        status: 'FULFILLED',
        OR: [
          { originalJoiningId: { in: frontier } },
          { replacementJoiningId: { in: frontier } },
        ],
      },
      select: {
        originalJoiningId: true,
        replacementJoiningId: true,
        closedAt: true,
      },
    });
    for (const c of cases) {
      if (c.replacementJoiningId === joiningId) tookSeatAt = c.closedAt;
      if (c.replacementJoiningId)
        replaced.set(c.replacementJoiningId, c.originalJoiningId);
    }
    frontier = [
      ...new Set(
        cases.flatMap((c) =>
          c.replacementJoiningId
            ? [c.originalJoiningId, c.replacementJoiningId]
            : [],
        ),
      ),
    ].filter((id) => !known.has(id));
    for (const id of frontier) known.add(id);
  }
  known.delete(joiningId);
  if (known.size === 0) return { earlier: [], paid: null };
  const earlier = await walkSeat(joiningId, (at) =>
    Promise.resolve(replaced.get(at) ?? null),
  );
  const others = [...known].sort();
  await tx.$queryRaw`SELECT "id" FROM "incentives" WHERE "joiningId" = ANY(${others}) ORDER BY "id" FOR UPDATE`;
  const rows = await tx.incentive.findMany({
    where: { joiningId: { in: others }, status: 'PAID' },
    select: { joiningId: true, amountPaise: true, ...SIDE_SELECT },
  });
  const own = tookSeatAt
    ? await tx.incentive.findMany({
        where: {
          joiningId,
          status: 'PAID',
          events: {
            some: { kind: 'PAID', createdAt: { gte: tookSeatAt } },
            none: { kind: 'PAID', createdAt: { lt: tookSeatAt } },
          },
        },
        select: { amountPaise: true, ...SIDE_SELECT },
      })
    : [];
  if (rows.length === 0 && own.length === 0) return { earlier, paid: null };
  const paid: SeatPaidAround = {
    earlier: { RECRUITER: 0, TL: 0 },
    later: { RECRUITER: 0, TL: 0 },
    own: { RECRUITER: 0, TL: 0 },
  };
  for (const row of own) paid.own[sideOfIncentive(row)] += row.amountPaise;
  for (const row of rows) {
    const before = row.joiningId !== null && earlier.includes(row.joiningId);
    paid[before ? 'earlier' : 'later'][sideOfIncentive(row)] += row.amountPaise;
  }
  return { earlier, paid };
}

/**
 * What the seat's payments elsewhere take off what comes back (T-2544, T-2546). `earlierIds` are the joinings before the
 * one asked about: their rows were already lowered by everything paid up to its link, so only what a later joining was
 * paid, and what that one was paid itself since, comes off them.
 */
type SeatOff = { paid: SeatPaidAround | null; earlierIds: readonly string[] };

const NOTHING_OFF: SeatOff = { paid: null, earlierIds: [] };

/** What is left of an amount after the seat's payments elsewhere on its side; each paisa of those is taken off once. */
function lessSeatPaid(
  { paid, earlierIds }: SeatOff,
  row: SideRow & { joiningId: string | null },
  amountPaise: number,
): number {
  if (!paid) return amountPaise;
  const side = sideOfIncentive(row);
  const onEarlier =
    row.joiningId !== null && earlierIds.includes(row.joiningId);
  let left = amountPaise;
  for (const part of onEarlier
    ? [paid.later, paid.own]
    : [paid.earlier, paid.later]) {
    const off = Math.min(part[side], left);
    part[side] -= off;
    left -= off;
  }
  return left;
}

/** Ends an original incentive the seat's payments elsewhere already cover (`SEAT_PAID_REASON`); nothing restores it later. */
async function lapseSeatPaid(
  tx: Prisma.TransactionClient,
  row: Pick<
    Prisma.IncentiveGetPayload<object>,
    'id' | 'status' | 'amountPaise'
  >,
  userId: string,
): Promise<void> {
  const { count } = await tx.incentive.updateMany({
    where: { id: row.id, status: row.status, amountPaise: row.amountPaise },
    data: {
      status: 'LAPSED',
      reason: SEAT_PAID_REASON,
      amountBeforeDropPaise: null,
      heldAt: null,
      holdReason: null,
    },
  });
  if (count === 0) return;
  await tx.incentiveEvent.create({
    data: {
      incentiveId: row.id,
      kind: 'LAPSED',
      fromStatus: row.status,
      toStatus: 'LAPSED',
      note: SEAT_PAID_REASON,
      byId: userId,
    },
    select: { id: true },
  });
}

/**
 * The open incentives of a replaced joining that the drop neither held nor cut (a Full drop payout rule, D-22367a) are
 * lowered by what the replacement was paid before it was linked (T-2544), and those of the joinings before it (T-2546). Only a link calls it, once per case, so the
 * same payment is never taken off twice.
 */
async function lowerOpenForSeat(
  tx: Prisma.TransactionClient,
  joiningId: string,
  seatPaid: SeatOff,
  userId: string,
): Promise<void> {
  const open = await tx.incentive.findMany({
    where: {
      joiningId:
        seatPaid.earlierIds.length > 0
          ? { in: [joiningId, ...seatPaid.earlierIds] }
          : joiningId,
      status: { in: ['PENDING', 'APPROVED'] },
      heldAt: null,
      amountBeforeDropPaise: null,
    },
    select: {
      id: true,
      joiningId: true,
      status: true,
      amountPaise: true,
      ...SIDE_SELECT,
    },
    orderBy: { code: 'asc' },
  });
  for (const row of open) {
    const left = lessSeatPaid(seatPaid, row, row.amountPaise);
    if (left === row.amountPaise) continue;
    if (left < 1) {
      await lapseSeatPaid(tx, row, userId);
      continue;
    }
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status, amountPaise: row.amountPaise },
      data: {
        status: 'PENDING',
        approvedAt: null,
        approvedById: null,
        amountPaise: left,
      },
    });
    if (count === 0) continue;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'REDUCED',
        fromStatus: row.status,
        toStatus: 'PENDING',
        note: seatPaidNote(row.amountPaise, left),
        byId: userId,
      },
      select: { id: true },
    });
  }
}

/**
 * Lifts the hold a drop put on the incentives of a joining (T-1748): a replacement joining was linked, or the candidate is
 * back at Joined. The rows are the original ones, so they keep their rule and amount. Only a hold with the drop's reason
 * is lifted. What the client's drop payout rule did to them is undone too (`restoreDropRuleIncentives`, T-2367); `note`
 * replaces the events' wording (a drop-day correction outside the period). Returns
 * how many were lifted or restored. After a Full drop payout rule nothing is held or cut (`applyDropIncentiveRule`
 * lifted the hold, T-2367aa), so this writes nothing and returns 0; whether a replacement's own incentive lapses is
 * `originalIncentiveStands`, not this count.
 *
 * One seat pays one full amount per side (T-2544, D-22544): whatever comes back, and any other open row when a replacement
 * is linked, is lowered by what the other joinings of the seat were already paid (`seatAround`); at nothing it
 * lapses with `SEAT_PAID_REASON`.
 *
 * The rows of the joinings that held the seat before this one come back too (T-2546, D-22546): when the seat's incentive
 * stood on one of them, this joining's drop held and cut it there.
 */
export async function releaseIncentiveHold(
  tx: Prisma.TransactionClient,
  where: { joiningId: string } | { submissionId: string },
  userId: string,
  note?: string,
): Promise<number> {
  const own =
    'joiningId' in where
      ? { id: where.joiningId }
      : { submissionId: where.submissionId };
  const joiningId =
    'joiningId' in where
      ? where.joiningId
      : (
          await tx.joining.findUnique({
            where: { submissionId: where.submissionId },
            select: { id: true },
          })
        )?.id;
  const seat = joiningId
    ? await seatAround(tx, joiningId)
    : { earlier: [], paid: null };
  const joining: Prisma.JoiningWhereInput =
    seat.earlier.length > 0 ? { OR: [own, { id: { in: seat.earlier } }] } : own;
  const seatPaid: SeatOff = { paid: seat.paid, earlierIds: seat.earlier };
  // Before the rows below come back: a link (no note, by joining) also settles what was open all along.
  if (seat.paid && 'joiningId' in where && note === undefined) {
    await lowerOpenForSeat(tx, where.joiningId, seatPaid, userId);
  }
  const held = await tx.incentive.findMany({
    where: {
      joining,
      status: 'PENDING',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    },
    select: {
      id: true,
      joiningId: true,
      status: true,
      amountPaise: true,
      amountBeforeDropPaise: true,
      ...SIDE_SELECT,
    },
    orderBy: { code: 'asc' },
  });
  let lifted = 0;
  for (const row of held) {
    const { id } = row;
    // A cut row is lowered where its amount is restored, below.
    const left =
      row.amountBeforeDropPaise === null
        ? lessSeatPaid(seatPaid, row, row.amountPaise)
        : row.amountPaise;
    if (left < 1) {
      await lapseSeatPaid(tx, row, userId);
      continue;
    }
    const lowered = left < row.amountPaise;
    const { count } = await tx.incentive.updateMany({
      where: { id, status: 'PENDING', holdReason: DROP_HOLD_REASON },
      data: {
        heldAt: null,
        holdReason: null,
        ...(lowered && { amountPaise: left }),
      },
    });
    if (count === 0) continue;
    lifted += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: id,
        kind: 'RELEASED',
        fromStatus: 'PENDING',
        toStatus: 'PENDING',
        note: withSeatNote(
          note ??
            'A replacement joined, or the candidate is back at Joined, so the hold is lifted.',
          row.amountPaise,
          left,
        ),
        byId: userId,
      },
      select: { id: true },
    });
  }
  return (
    lifted +
    (await restoreDropRuleIncentives(tx, joining, userId, {
      note: note ?? DROP_RULE_RESTORED_NOTE,
      seatPaid,
    }))
  );
}

/** An event's note, with what the seat was paid elsewhere when that lowered the amount. */
function withSeatNote(note: string, fullPaise: number, leftPaise: number) {
  return leftPaise < fullPaise
    ? `${note} ${seatPaidNote(fullPaise, leftPaise)}`
    : note;
}

/** The note of the event that undoes the client's drop payout rule on an incentive (T-2367, D-22367). */
export const DROP_RULE_RESTORED_NOTE =
  "A replacement joined, or the candidate is back at Joined, so the client's drop payout rule no longer applies and the incentive is restored.";

/**
 * Undoes the client's drop payout rule on the incentives of a joining (T-2367, D-22367), as the vendor side rejects the
 * liability the rule proposed: a row the rule lapsed (reason `DROP_RULE_LAPSE_REASON`) goes back to `PENDING`, and an
 * open row it cut gets `amountBeforeDropPaise` back and goes to `PENDING` (an approval of the cut amount ends, so it is
 * approved again at the full one). A hold that is not the drop's stays. A row the cut amount was already paid on stays
 * paid, and the rest of its full amount is raised as a new row (`raiseDropRest`, T-2544). A lapsed row is skipped when a live row already takes its place (the partial
 * unique indexes). Each write is guarded on the status and amount read; one `RELEASED` event per restored row, with
 * `note`. `unapprovedOnly` leaves an approved or paid cut row as it is (a drop-day correction, `recutDropRuleIncentives`).
 * `seatPaid` is what other joinings of the seat were paid, taken off what comes back (T-2544); a recut passes none, as the
 * rows it restores are cut again. Returns how many were restored or completed.
 */
async function restoreDropRuleIncentives(
  tx: Prisma.TransactionClient,
  joining: Prisma.JoiningWhereInput,
  userId: string,
  opts: {
    note: string;
    unapprovedOnly?: boolean;
    seatPaid?: SeatOff;
  },
): Promise<number> {
  const rows = await tx.incentive.findMany({
    where: {
      joining,
      OR: [
        { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON },
        {
          status: {
            in: opts.unapprovedOnly
              ? ['PENDING']
              : ['PENDING', 'APPROVED', 'PAID'],
          },
          amountBeforeDropPaise: { not: null },
        },
      ],
    },
    select: {
      id: true,
      status: true,
      amountPaise: true,
      amountBeforeDropPaise: true,
      ruleId: true,
      recipientId: true,
      joiningId: true,
      receiptOn: true,
      topUpSeq: true,
      month: true,
      ruleName: true,
      kind: true,
      basisPoints: true,
      ratePaise: true,
      feePaise: true,
      dueOn: true,
      ...SIDE_SELECT,
    },
    orderBy: { code: 'asc' },
  });
  const seatPaid = opts.seatPaid ?? NOTHING_OFF;
  let restored = 0;
  for (const row of rows) {
    if (row.status === 'PAID') {
      if (await raiseDropRest(tx, row, userId, seatPaid)) restored += 1;
      continue;
    }
    if (row.status === 'LAPSED' && (await liveInPlaceOf(tx, row))) continue;
    const full = row.amountBeforeDropPaise ?? row.amountPaise;
    const left = lessSeatPaid(seatPaid, row, full);
    if (left < 1) {
      await lapseSeatPaid(tx, row, userId);
      continue;
    }
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status, amountPaise: row.amountPaise },
      data: {
        status: 'PENDING',
        reason: null,
        approvedAt: null,
        approvedById: null,
        amountPaise: left,
        amountBeforeDropPaise: null,
      },
    });
    if (count === 0) continue;
    restored += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'RELEASED',
        fromStatus: row.status,
        toStatus: 'PENDING',
        note: withSeatNote(opts.note, full, left),
        byId: userId,
      },
      select: { id: true },
    });
  }
  return restored;
}

/** The note of an incentive put back when someone moved out of Joined is dropped (T-2549). */
export const LEFT_JOINED_RESTORED_NOTE =
  "The candidate had joined, was moved back and is now dropped, so this follows the client's drop payout rule like any drop after joining.";

/**
 * Puts back the incentives that a move out of Joined lapsed (`LEFT_JOINED_REASON`), when that candidate is dropped
 * afterwards (T-2549, D-22549): the drop is then decided as one straight from Joined. The newest lapse of each comes back,
 * as `PENDING` (its approval ended), and none while a live row takes its place. Rows lapsed for another reason stay.
 */
export async function restoreLeftIncentives(
  tx: Prisma.TransactionClient,
  submissionId: string,
  userId: string,
): Promise<void> {
  const rows = await tx.incentive.findMany({
    where: {
      joining: { submissionId },
      status: 'LAPSED',
      reason: LEFT_JOINED_REASON,
    },
    select: {
      id: true,
      joiningId: true,
      ruleId: true,
      recipientId: true,
      receiptOn: true,
      topUpSeq: true,
    },
    orderBy: { code: 'desc' },
  });
  for (const row of rows) {
    if (await liveInPlaceOf(tx, row)) continue;
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: 'LAPSED' },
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
        note: LEFT_JOINED_RESTORED_NOTE,
        byId: userId,
      },
      select: { id: true },
    });
  }
}

/** Whether a live row already takes the place of a lapsed one (the partial unique indexes), so it cannot come back. */
export async function liveInPlaceOf(
  tx: Prisma.TransactionClient,
  row: {
    id: string;
    joiningId: string | null;
    ruleId: string | null;
    recipientId: string;
    receiptOn: Date | null;
    topUpSeq: number;
  },
): Promise<boolean> {
  const live = await tx.incentive.findFirst({
    where: {
      id: { not: row.id },
      joiningId: row.joiningId,
      receiptOn: row.receiptOn,
      topUpSeq: row.topUpSeq,
      status: { not: 'LAPSED' },
      ...(row.ruleId === null
        ? { ruleId: null, recipientId: row.recipientId }
        : { ruleId: row.ruleId }),
    },
    select: { id: true },
  });
  return live !== null;
}

/** The note of the RAISED event of the rest of an incentive paid at its cut amount (T-2544, D-22544). */
export function dropRestNote(paidPaise: number, fullPaise: number): string {
  return `The rest of the full incentive: ${formatRupees(paidPaise)} of ${formatRupees(fullPaise)} was paid after the drop, and the cut no longer applies because a replacement joined, the candidate is back at Joined, or the drop day was corrected.`;
}

/**
 * One seat pays one full amount (T-2544, D-22544): an incentive the client's drop payout rule cut and that was paid at
 * the cut amount stays paid, and what is missing to the full amount is raised as its own `PENDING` row on the same
 * person, joining, rule and receipt day, on the next free `topUpSeq`. The guarded update clears `amountBeforeDropPaise`
 * on the paid row first; only the caller that cleared it writes the rest, so a second call or a lost race raises
 * nothing, and reversing the payment later leaves the paid row at its cut amount beside the rest. What other joinings of
 * the seat were paid (`seatPaid`) is taken off the rest first; when nothing is left no row is raised and a `REDUCED` event
 * on the paid row says why.
 */
async function raiseDropRest(
  tx: Prisma.TransactionClient,
  row: Pick<
    Prisma.IncentiveGetPayload<object>,
    | 'id'
    | 'amountPaise'
    | 'amountBeforeDropPaise'
    | 'ruleId'
    | 'recipientId'
    | 'joiningId'
    | 'receiptOn'
    | 'month'
    | 'ruleName'
    | 'kind'
    | 'basisPoints'
    | 'ratePaise'
    | 'feePaise'
    | 'dueOn'
  > &
    SideRow,
  userId: string,
  seatPaid: SeatOff,
): Promise<boolean> {
  const full = row.amountBeforeDropPaise;
  if (full === null) return false;
  const { count } = await tx.incentive.updateMany({
    where: {
      id: row.id,
      status: 'PAID',
      amountPaise: row.amountPaise,
      amountBeforeDropPaise: full,
    },
    data: { amountBeforeDropPaise: null },
  });
  const rest = full - row.amountPaise;
  if (count === 0 || rest < 1) return false;
  const left = lessSeatPaid(seatPaid, row, rest);
  if (left < 1) {
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'REDUCED',
        fromStatus: 'PAID',
        toStatus: 'PAID',
        note: seatPaidNote(rest, left),
        byId: userId,
      },
      select: { id: true },
    });
    return false;
  }
  const last = await tx.incentive.aggregate({
    where: {
      ruleId: row.ruleId,
      recipientId: row.recipientId,
      joiningId: row.joiningId,
      receiptOn: row.receiptOn,
      status: { not: 'LAPSED' },
    },
    _max: { topUpSeq: true },
  });
  const raised = await tx.incentive.create({
    data: {
      ruleId: row.ruleId,
      recipientId: row.recipientId,
      joiningId: row.joiningId,
      receiptOn: row.receiptOn,
      topUpSeq: (last._max.topUpSeq ?? 0) + 1,
      month: row.month,
      ruleName: row.ruleName,
      kind: row.kind,
      basisPoints: row.basisPoints,
      ratePaise: row.ratePaise,
      feePaise: row.feePaise,
      dueOn: row.dueOn,
      amountPaise: left,
    },
    select: { id: true },
  });
  await tx.incentiveEvent.create({
    data: {
      incentiveId: raised.id,
      kind: 'RAISED',
      fromStatus: null,
      toStatus: 'PENDING',
      note: withSeatNote(dropRestNote(row.amountPaise, full), rest, left),
      byId: userId,
    },
    select: { id: true },
  });
  return true;
}

/** The note of the events of a drop-day correction that works the client's drop payout rule out again (the payout audit). */
export const DROP_DAY_CORRECTED_NOTE =
  "The drop day was corrected, so the client's drop payout rule is worked out again on the new day.";

/**
 * Undoes what the drop rule did to the open incentives of these joinings before it is worked out again: a row it cut or
 * lapsed comes back whole. One approved or paid at the cut keeps the amount it was approved at.
 */
export async function undoDropRuleCuts(
  tx: Prisma.TransactionClient,
  joiningIds: string[],
  userId: string,
): Promise<void> {
  await restoreDropRuleIncentives(tx, { id: { in: joiningIds } }, userId, {
    note: DROP_DAY_CORRECTED_NOTE,
    unapprovedOnly: true,
  });
}

/**
 * A drop-day correction inside the replacement period while the case is open (the payout audit): the incentive side of
 * the client's drop payout rule is worked out again on the new day. Only `PRO_RATA` depends on the day (Zero lapses and
 * Full keeps the whole whatever the day), so only it does anything: each row the rule cut or lapsed that is not approved
 * is restored (`undoDropRuleCuts`) and cut again from its full amount
 * (`applyDropIncentiveRule`, which never cuts a row twice). An approved or paid cut row keeps the amount it was approved
 * at. Returns what the new cut did.
 */
export async function recutDropRuleIncentives(
  tx: Prisma.TransactionClient,
  input: Parameters<typeof applyDropIncentiveRule>[1],
): Promise<DropIncentiveOutcome> {
  if (input.rule !== 'PRO_RATA') return { lapsed: 0, reduced: 0, released: 0 };
  await undoDropRuleCuts(
    tx,
    [input.joiningId, ...(input.earlier ?? [])],
    input.userId,
  );
  return applyDropIncentiveRule(tx, input);
}

/**
 * The two people a seat pays (D-119): its Recruiter and their Team Lead. One incentive per seat holds per side (T-2544):
 * the Recruiter's row never takes the Team Lead's, whose rule can fall due on another day or basis.
 */
export const INCENTIVE_SIDES = [
  'RECRUITER',
  'TL',
] as const satisfies readonly IncentiveRoleScope[];

/** The side a person is paid on. */
export function sideOfRole(role: Role): IncentiveRoleScope {
  return isTeamLead(role) ? 'TL' : 'RECRUITER';
}

/** The side an incentive pays: its rule's, or for a job term (no rule) its recipient's role. `onSide` is the `where` twin. */
export function sideOfIncentive(row: {
  rule: { roleScope: IncentiveRoleScope } | null;
  recipient: { role: Role };
}): IncentiveRoleScope {
  return row.rule?.roleScope ?? sideOfRole(row.recipient.role);
}

/** The incentives that pay one side of a seat. */
export function onSide(side: IncentiveRoleScope): Prisma.IncentiveWhereInput {
  return {
    OR: [
      { rule: { is: { roleScope: side } } },
      {
        ruleId: null,
        recipient: { role: side === 'TL' ? 'TL' : { not: 'TL' } },
      },
    ],
  };
}

/**
 * Lapses the open incentives of the joining that replaced a dropped candidate (T-1747, FLOW-048) on one side of the seat
 * (T-2544): the seat's original incentive was restored "under original terms", so the seat earns one. A paid one stays, and
 * nothing lapsed or cut before comes back to it.
 * Returns how many lapsed.
 */
export async function lapseReplacementIncentives(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
  side: IncentiveRoleScope,
  reason: string = REPLACEMENT_SEAT_REASON,
): Promise<number> {
  // Nothing of this joining comes back later beside the seat's incentive: not a row its own drop or a move out of Joined
  // lapsed, nor the rest of one paid at its cut (T-2545f).
  await tx.incentive.updateMany({
    where: {
      joiningId: replacementJoiningId,
      status: 'LAPSED',
      reason: { in: [DROP_RULE_LAPSE_REASON, LEFT_JOINED_REASON] },
      ...onSide(side),
    },
    data: { reason },
  });
  await tx.incentive.updateMany({
    where: {
      joiningId: replacementJoiningId,
      status: 'PAID',
      amountBeforeDropPaise: { not: null },
      ...onSide(side),
    },
    data: { amountBeforeDropPaise: null },
  });
  const open = await tx.incentive.findMany({
    where: {
      joiningId: replacementJoiningId,
      status: { in: ['PENDING', 'APPROVED'] },
      ...onSide(side),
    },
    select: { id: true, status: true },
  });
  let lapsed = 0;
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: 'LAPSED',
        reason,
        heldAt: null,
        holdReason: null,
      },
    });
    if (count === 0) continue;
    lapsed += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'LAPSED',
        fromStatus: row.status,
        toStatus: 'LAPSED',
        note: reason,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return lapsed;
}

/** The statuses an incentive stands in: open or paid (a rejected, cancelled or lapsed one does not hold its seat). */
export const STANDING_INCENTIVE = {
  status: { in: ['PENDING', 'APPROVED', 'PAID'] },
} satisfies Prisma.IncentiveWhereInput;

/**
 * Whether the seat a replacement takes already has its incentive for one side (T-1747, T-2367aa): a joining that held the
 * seat before it has one still open or paid, under any rule or term that pays that side. Asked after `releaseIncentiveHold` when a replacement is
 * linked: a row it restored counts, and so does one that was never held or cut (a Full drop payout rule makes it payable
 * at once, D-22367a, or it was paid before the drop). The whole chain counts (T-2544): the original, the one it replaced,
 * and so on. The same test as the raise sweep's `coveredByEarlier`, so linking a replacement and raising one agree: one
 * seat, one incentive.
 */
export async function originalIncentiveStands(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  side: IncentiveRoleScope,
): Promise<boolean> {
  const earlier = await earlierSeatJoinings(tx, replacementJoiningId);
  if (earlier.length === 0) return false;
  const live = await tx.incentive.count({
    where: {
      joiningId: { in: earlier },
      ...STANDING_INCENTIVE,
      ...onSide(side),
    },
  });
  return live > 0;
}

/**
 * The rule sweep's prefilter (T-1747, T-2317): a joining that replaces a dropped one whose own incentive for the rule's
 * side stands (open or paid, whichever rule or term raised it) earns that side none, so the seat has one incentive. A joining that replaces a seat whose
 * incentive lapsed or was never raised earns its own. It sees one link only: a `where` cannot walk a chain, so every pass
 * also checks `coveredByEarlier` (`seat-earner.ts`) on the page it read. The term passes pay both sides, so they only do
 * the latter.
 */
export function coveredByOriginal(
  side: IncentiveRoleScope,
): Prisma.JoiningWhereInput {
  return {
    NOT: {
      replacementFor: {
        is: {
          status: 'FULFILLED',
          originalJoining: {
            incentives: { some: { ...STANDING_INCENTIVE, ...onSide(side) } },
          },
        },
      },
    },
  };
}

/**
 * A joining dropped after joining inside the replacement period whose client's drop payout rule still pays an incentive
 * (T-2367a, D-22367a): the submission is live and Dropped, the joining has its drop day, the drop opened a replacement
 * case (the clause's own test, `openReplacementCase`) that is `OPEN` or `CANCELLED`, and the client's rule is Pro rata
 * or Full. A cancelled case (no replacement) keeps it payable: the client rule already settled the payout (T-2367aaa,
 * Owner answer). A Zero client or a drop outside the period (no case) is not one; a fulfilled case is the replacement
 * path (`COUNTED_JOINING`). The raise sweep prices it with `raisedDropAmountPaise`.
 */
export const DROPPED_PAYABLE_JOINING: Prisma.JoiningWhereInput = {
  droppedOn: { not: null },
  submission: {
    AND: [
      LIVE_SUBMISSION,
      { stage: 'DROPPED' },
      EVER_JOINED_SUBMISSION,
      {
        requirement: {
          client: { dropPayoutRule: { in: ['PRO_RATA', 'FULL'] } },
        },
      },
    ],
  },
  replacementCases: { some: { status: { in: ['OPEN', 'CANCELLED'] } } },
  // A joining whose only cases were cancelled because the drop day was corrected out of the period never dropped inside it.
  NOT: {
    replacementCases: {
      every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
    },
  },
};

/**
 * A joining dropped after joining with no replacement case (or only one cancelled because the drop day was corrected out
 * of the period, `DROP_DAY_OUTSIDE_NOTE`): no case could open (after the period, no approved replacement days, or no
 * deadline days), so no replacement is owed and nothing held its incentives; they stay payable, and one not
 * raised yet is raised in full when it matures (`PER_JOINING_RAISABLE`, T-2544). Only an open case
 * holds (`holdDroppedIncentives`). The candidate did join (`EVER_JOINED_SUBMISSION`, T-2508, D-22508a): a drop from
 * Selected has a drop day too, but nobody joined, so no fee and no incentive is owed. Billing adds a Full client's drop
 * inside the period on top (`DROPPED_BILLABLE_JOINING`, `invoices/billable-page.ts`, T-2523); this one stays as it is.
 */
export const DROPPED_OUTSIDE_PERIOD_JOINING: Prisma.JoiningWhereInput = {
  droppedOn: { not: null },
  submission: {
    AND: [LIVE_SUBMISSION, { stage: 'DROPPED' }, EVER_JOINED_SUBMISSION],
  },
  // No case, or only ones cancelled because the drop day was corrected out of the period (the payout audit).
  replacementCases: {
    every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
  },
};

/**
 * The in-memory twin of `DROPPED_OUTSIDE_PERIOD_JOINING` for a joining already read as raisable: dropped, with no
 * replacement case but one a drop-day correction cancelled. Change the two together.
 */
export function droppedOutsidePeriod(joining: {
  droppedOn: Date | null;
  submission: { stage: Stage };
  replacementCases: readonly { status: string; note: string | null }[];
}): boolean {
  return (
    joining.submission.stage === 'DROPPED' &&
    joining.droppedOn !== null &&
    joining.replacementCases.every(
      (c) => c.status === 'CANCELLED' && c.note === DROP_DAY_OUTSIDE_NOTE,
    )
  );
}

/**
 * The joinings a monthly slab rule counts (T-2544): Joined, or dropped outside the replacement period, whose fee the
 * client owes. A drop inside the period is not one: a slab pays every joining in full.
 */
export const SLAB_RAISABLE: Prisma.JoiningWhereInput = {
  OR: [JOINED_JOINING, DROPPED_OUTSIDE_PERIOD_JOINING],
};

/**
 * The joinings a per-joining rule or term raises for (T-2367a, T-2544, D-22544): Joined, dropped outside the replacement
 * period (in full, whatever the client's drop payout rule: the client is billed), or dropped inside it under a rule that
 * pays and not replaced (a replaced one is the replacement's path). Each is in `COUNTED_JOINING`, so what is raised can be
 * approved and paid.
 */
export const PER_JOINING_RAISABLE: Prisma.JoiningWhereInput = {
  OR: [
    JOINED_JOINING,
    DROPPED_OUTSIDE_PERIOD_JOINING,
    {
      AND: [
        DROPPED_PAYABLE_JOINING,
        { replacementCases: { none: { status: 'FULFILLED' } } },
      ],
    },
  ],
};

/**
 * A joining whose incentive still counts (T-1748): one that is Joined, a dropped one whose seat a replacement
 * filled (FULFILLED case), whose held incentive was restored under its original terms, a dropped one inside the
 * replacement period whose client's drop payout rule pays (`DROPPED_PAYABLE_JOINING`, T-2367a; its case open or
 * cancelled, T-2367aaa), so the cut or full incentive the rule keeps can be approved and paid, or one dropped outside the
 * period (`DROPPED_OUTSIDE_PERIOD_JOINING`).
 */
export const COUNTED_JOINING: Prisma.JoiningWhereInput = {
  OR: [
    JOINED_JOINING,
    { replacementCases: { some: { status: 'FULFILLED' } } },
    DROPPED_PAYABLE_JOINING,
    DROPPED_OUTSIDE_PERIOD_JOINING,
  ],
};
