import {
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  droppedIncentiveKeptPaise,
  type ClientDropPayoutRule,
  type Stage,
} from '@fa/shared';
import { daysBetween, fromDbDate, indiaDay } from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import { commercialFor } from '../invoices/rate-snapshot.js';
import { formatRupees } from '../payments/rupees.js';
import { clauseRefusal } from '../replacement-cases/replacement-window.js';

/** Why an incentive lapses when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** Why an incentive is held when its candidate is dropped (T-1748, FLOW-048); the replacement joining or a return to Joined lifts it. */
export const DROP_HOLD_REASON =
  'The candidate was dropped. The incentive is held until a replacement joins.';

/** Why the incentive of a replacement who takes a held seat lapses (T-1747, FLOW-048): the original incentive stands. */
export const REPLACEMENT_SEAT_REASON =
  'This joining replaces a dropped candidate whose held incentive was restored, so the seat earns one incentive.';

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
 * move's own transaction. Moving a candidate from Joined to Dropped inside the replacement clause (`dropInsideClause`)
 * holds the per-joining incentives of that joining that are still `PENDING` or `APPROVED` (they cannot be approved, paid
 * or put on a payslip) so a replacement joining can restore them; a drop outside it leaves them payable; moving from Joined to any other stage lapses them. Moving from Dropped back to Joined lifts the hold. Each is a
 * guarded update on the status read, so one paid at the same moment stays paid (the move never fails for it). A `PAID`
 * incentive stays; recovery is outside the system. A slab incentive is a month's total and is not touched (cancel it by
 * hand). Incentives are raised only once a joining has matured, so a move out of Joined before then has nothing to hold
 * or lapse. Every other move does nothing.
 */
export async function lapseIncentives(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.from === 'DROPPED' && move.to === 'JOINED') {
    await releaseIncentiveHold(
      tx,
      { submissionId: move.submissionId },
      move.userId,
    );
    return;
  }
  if (move.from !== 'JOINED' || move.to === 'JOINED') return;
  const dropped = move.to === 'DROPPED';
  const open = await tx.incentive.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      joining: { submissionId: move.submissionId },
      ...(dropped && { heldAt: null }),
    },
    select: { id: true, status: true },
  });
  // A drop outside the replacement clause owes no replacement, so nothing could lift a hold: the incentives stay as they are.
  if (dropped && open.length > 0) {
    if (!(await dropInsideClause(tx, move.submissionId))) return;
  }
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: dropped
        ? {
            // A hold also ends an approval, so it is approved again after the release.
            status: 'PENDING',
            approvedAt: null,
            approvedById: null,
            heldAt: new Date(),
            holdReason: DROP_HOLD_REASON,
          }
        : {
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
        kind: dropped ? 'HELD' : 'LAPSED',
        fromStatus: row.status,
        toStatus: dropped ? 'PENDING' : 'LAPSED',
        note: dropped ? DROP_HOLD_REASON : LEFT_JOINED_REASON,
        byId: move.userId,
      },
      select: { id: true },
    });
  }
}

/**
 * Whether the drop of this submission's joining falls inside its replacement clause, by the same source and test that
 * open the replacement case (`openReplacementCase`: `commercialFor`'s replacement days while the JD is approved,
 * `clauseRefusal`, the end day inside, T-2439). The drop day is the joining's `droppedOn`, which the move has just written
 * (a backdated drop keeps its own day), else today's India day. No joining, no approved replacement days, or a drop after
 * the period is outside: no case can open, so no replacement can ever lift a hold.
 */
async function dropInsideClause(
  tx: Prisma.TransactionClient,
  submissionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const joining = await tx.joining.findUnique({
    where: { submissionId },
    select: {
      joiningDate: true,
      droppedOn: true,
      rateSnapshotAt: true,
      rateFeePaise: true,
      rateFeePercentBp: true,
      rateReplacementDays: true,
      submission: {
        select: {
          requirement: {
            select: {
              approvalStatus: true,
              feePaise: true,
              feePercentBp: true,
              replacementDays: true,
            },
          },
        },
      },
    },
  });
  if (!joining) return false;
  const dropDay = joining.droppedOn
    ? fromDbDate(joining.droppedOn)
    : indiaDay(now);
  const { replacementDays, jdApproved } = commercialFor(
    joining,
    joining.submission.requirement,
  );
  return (
    clauseRefusal(
      fromDbDate(joining.joiningDate),
      dropDay,
      jdApproved ? replacementDays : null,
    ) === null
  );
}

/** Why an incentive lapses under a client's Zero drop payout rule (T-2367, D-22367). */
export const DROP_RULE_LAPSE_REASON =
  "The candidate dropped inside the replacement period and the client's drop payout rule is Zero.";

/** What the drop payout rule did to each open incentive of the joining. */
export type DropIncentiveOutcome = {
  lapsed: number;
  reduced: number;
  /** Rows whose drop hold `FULL` lifted (T-2367aa); 0 under `ZERO` and `PRO_RATA`. */
  released: number;
};

/** The note of the event that lifts the drop hold under a client's Full drop payout rule (T-2367aa, D-22367a). */
export const DROP_RULE_FULL_RELEASED_NOTE =
  "The client's drop payout rule is Full, so the client pays in full despite the drop and the incentive is payable now.";

/**
 * The incentive side of a client's drop payout rule (T-2367, D-22367, Owner answer 2026-11-26), in the drop's
 * transaction, on a drop after joining inside the replacement period: each per-joining incentive of the joining still
 * `PENDING` or `APPROVED` keeps `droppedIncentiveKeptPaise` (the vendor's pro-rata formula over the clause's days):
 * `ZERO` lapses it, `PRO_RATA` cuts it to the share served (a `REDUCED` event, the old amount kept in
 * `amountBeforeDropPaise`; a cut to nothing lapses it) and lifts the drop's hold so it can be approved and paid at that
 * amount, `FULL` keeps the whole and lifts the drop's hold (a `RELEASED` event), so it is approved and paid at once
 * (T-2367aa, D-22367a, Owner answer 2026-11-26: the client pays in full despite the drop). Like the vendor liability the
 * rule proposes, a `ZERO` or `PRO_RATA` change is undone when a replacement joins or the candidate is back at Joined
 * (`releaseIncentiveHold`); after `FULL` there is nothing held or cut, so that finds nothing. A `PAID` incentive stays
 * (recovery is outside the system, D-119). Each write is guarded on the status and amount (or hold) read, so a row
 * changed meanwhile is left alone. Nothing is raised here: a joining not yet matured at the
 * drop is raised by the sweep once it matures, under the same rule (`DROPPED_PAYABLE_JOINING`, `raisedDropAmountPaise`,
 * T-2367a).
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
  },
): Promise<DropIncentiveOutcome> {
  const outcome: DropIncentiveOutcome = { lapsed: 0, reduced: 0, released: 0 };
  if (input.rule === 'FULL') {
    outcome.released = await releaseFullRuleHold(
      tx,
      input.joiningId,
      input.userId,
    );
    return outcome;
  }
  const daysServed = dropDaysServed(input.joiningDay, input.dropDay);
  const open = await tx.incentive.findMany({
    where: {
      joiningId: input.joiningId,
      status: { in: ['PENDING', 'APPROVED'] },
    },
    select: { id: true, status: true, amountPaise: true, holdReason: true },
  });
  for (const row of open) {
    const kept = droppedIncentiveKeptPaise(
      input.rule,
      row.amountPaise,
      daysServed,
      input.replacementDays,
    );
    if (kept === row.amountPaise) continue;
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
          note: DROP_RULE_LAPSE_REASON,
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
        ),
        byId: input.userId,
      },
      select: { id: true },
    });
  }
  return outcome;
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
    const { count } = await tx.incentive.updateMany({
      where: { id, status: 'PENDING', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, holdReason: null },
    });
    if (count === 0) continue;
    released += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: id,
        kind: 'RELEASED',
        fromStatus: 'PENDING',
        toStatus: 'PENDING',
        note: DROP_RULE_FULL_RELEASED_NOTE,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return released;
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

/** The `REDUCED` event's note: what it was, what is kept and why. */
export function droppedIncentiveNote(
  rule: ClientDropPayoutRule,
  fromPaise: number,
  toPaise: number,
  daysServed: number,
  periodDays: number,
): string {
  return `${formatRupees(fromPaise)} cut to ${formatRupees(toPaise)}: dropped on day ${daysServed} of the ${periodDays}-day replacement period, client's drop payout rule ${CLIENT_DROP_PAYOUT_RULE_LABEL[rule].toLowerCase()}.`;
}

/**
 * Lifts the hold a drop put on the incentives of a joining (T-1748): a replacement joining was linked, or the candidate is
 * back at Joined. The rows are the original ones, so they keep their rule and amount. Only a hold with the drop's reason
 * is lifted. What the client's drop payout rule did to them is undone too (`restoreDropRuleIncentives`, T-2367). Returns
 * how many were lifted or restored. After a Full drop payout rule nothing is held or cut (`applyDropIncentiveRule`
 * lifted the hold, T-2367aa), so this writes nothing and returns 0; whether a replacement's own incentive lapses is
 * `originalIncentiveStands`, not this count.
 */
export async function releaseIncentiveHold(
  tx: Prisma.TransactionClient,
  where: { joiningId: string } | { submissionId: string },
  userId: string,
): Promise<number> {
  const joining =
    'joiningId' in where
      ? { id: where.joiningId }
      : { submissionId: where.submissionId };
  const held = await tx.incentive.findMany({
    where: {
      joining,
      status: 'PENDING',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    },
    select: { id: true },
  });
  let lifted = 0;
  for (const { id } of held) {
    const { count } = await tx.incentive.updateMany({
      where: { id, status: 'PENDING', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, holdReason: null },
    });
    if (count === 0) continue;
    lifted += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: id,
        kind: 'RELEASED',
        fromStatus: 'PENDING',
        toStatus: 'PENDING',
        note: 'A replacement joined, or the candidate is back at Joined, so the hold is lifted.',
        byId: userId,
      },
      select: { id: true },
    });
  }
  return lifted + (await restoreDropRuleIncentives(tx, joining, userId));
}

/** The note of the event that undoes the client's drop payout rule on an incentive (T-2367, D-22367). */
export const DROP_RULE_RESTORED_NOTE =
  "A replacement joined, or the candidate is back at Joined, so the client's drop payout rule no longer applies and the incentive is restored.";

/**
 * Undoes the client's drop payout rule on the incentives of a joining (T-2367, D-22367), as the vendor side rejects the
 * liability the rule proposed: a row the rule lapsed (reason `DROP_RULE_LAPSE_REASON`) goes back to `PENDING`, and an
 * open row it cut gets `amountBeforeDropPaise` back and goes to `PENDING` (an approval of the cut amount ends, so it is
 * approved again at the full one). A hold that is not the drop's stays. A row the cut amount was already paid on stays
 * (recovery is outside the system, D-119). A lapsed row is skipped when a live row already takes its place (the partial
 * unique indexes). Each write is guarded on the status and amount read; one `RELEASED` event per restored row. Returns
 * how many were restored.
 */
async function restoreDropRuleIncentives(
  tx: Prisma.TransactionClient,
  joining: Prisma.JoiningWhereInput,
  userId: string,
): Promise<number> {
  const rows = await tx.incentive.findMany({
    where: {
      joining,
      OR: [
        { status: 'LAPSED', reason: DROP_RULE_LAPSE_REASON },
        {
          status: { in: ['PENDING', 'APPROVED'] },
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
    },
  });
  let restored = 0;
  for (const row of rows) {
    if (row.status === 'LAPSED') {
      const live = await tx.incentive.findFirst({
        where: {
          id: { not: row.id },
          joiningId: row.joiningId,
          receiptOn: row.receiptOn,
          status: { not: 'LAPSED' },
          ...(row.ruleId === null
            ? { ruleId: null, recipientId: row.recipientId }
            : { ruleId: row.ruleId }),
        },
        select: { id: true },
      });
      if (live) continue;
    }
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status, amountPaise: row.amountPaise },
      data: {
        status: 'PENDING',
        reason: null,
        approvedAt: null,
        approvedById: null,
        amountPaise: row.amountBeforeDropPaise ?? row.amountPaise,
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
        note: DROP_RULE_RESTORED_NOTE,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return restored;
}

/**
 * Lapses the open incentives of the joining that replaced a dropped candidate (T-1747, FLOW-048): the seat's original
 * incentive was restored "under original terms", so the seat earns one. A paid one stays. Returns how many lapsed.
 */
export async function lapseReplacementIncentives(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<number> {
  const open = await tx.incentive.findMany({
    where: {
      joiningId: replacementJoiningId,
      status: { in: ['PENDING', 'APPROVED'] },
    },
    select: { id: true, status: true },
  });
  let lapsed = 0;
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: 'LAPSED',
        reason: REPLACEMENT_SEAT_REASON,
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
        note: REPLACEMENT_SEAT_REASON,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return lapsed;
}

/**
 * Whether the seat's original incentive stands (T-1747, T-2367aa): the dropped joining has an incentive still open or
 * paid, under any rule or term. Asked after `releaseIncentiveHold` when a replacement is linked: a row it restored
 * counts, and so does one that was never held or cut (a Full drop payout rule makes it payable at once, D-22367a, or
 * it was paid before the drop). The same test as the raise sweep's `coveredByOriginalTerm`, so linking a replacement
 * and raising one agree: one seat, one incentive.
 */
export async function originalIncentiveStands(
  tx: Prisma.TransactionClient,
  originalJoiningId: string,
): Promise<boolean> {
  const live = await tx.incentive.count({
    where: {
      joiningId: originalJoiningId,
      status: { in: ['PENDING', 'APPROVED', 'PAID'] },
    },
  });
  return live > 0;
}

/**
 * The raise sweep's filter (T-1747): a joining that replaces a dropped one whose own incentive under the same rule is
 * still live (open or paid) earns none, so the seat has one incentive. A joining that replaces a seat whose incentive
 * lapsed or was never raised earns its own.
 */
export function coveredByOriginal(ruleId: string): Prisma.JoiningWhereInput {
  return {
    NOT: {
      replacementFor: {
        is: {
          status: 'FULFILLED',
          originalJoining: {
            incentives: {
              some: {
                ruleId,
                status: { in: ['PENDING', 'APPROVED', 'PAID'] },
              },
            },
          },
        },
      },
    },
  };
}

/**
 * The replacement guard for a term row (T-2317, D-22317): a term row has no rule, so the original's incentive stands
 * whichever rule (or term) raised it. A joining that replaces a dropped one whose own incentive is still live (open or
 * paid) earns no term row; a replacement of a seat whose incentive lapsed or was never raised earns its own.
 */
export function coveredByOriginalTerm(): Prisma.JoiningWhereInput {
  return {
    NOT: {
      replacementFor: {
        is: {
          status: 'FULFILLED',
          originalJoining: {
            incentives: {
              some: { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
            },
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
      {
        requirement: {
          client: { dropPayoutRule: { in: ['PRO_RATA', 'FULL'] } },
        },
      },
    ],
  },
  replacementCases: { some: { status: { in: ['OPEN', 'CANCELLED'] } } },
};

/**
 * A joining dropped after joining with no replacement case at all: the drop was outside the replacement clause (after the
 * period, or no approved replacement days), so no replacement is owed and `lapseIncentives` did not hold its incentives;
 * they stay payable. A drop inside the clause opens a case (or, refused for missing deadline days, keeps the hold, which
 * approve and pay still refuse).
 */
export const DROPPED_OUTSIDE_PERIOD_JOINING: Prisma.JoiningWhereInput = {
  droppedOn: { not: null },
  submission: { AND: [LIVE_SUBMISSION, { stage: 'DROPPED' }] },
  replacementCases: { none: {} },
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
