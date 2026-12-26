import { BadRequestException, ConflictException } from '@nestjs/common';
import { dropLiabilityRule, type ClientDropPayoutRule } from '@fa/shared';
import { daysBetween, toDbDate } from '../common/date-only.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import {
  isInsideReplacementPeriod,
  replacementPeriodEnd,
} from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import { inSavepoint } from '../replacement-cases/drop-after-joining.js';
import {
  openReplacementCase,
  type DroppedPlacement,
} from '../replacement-cases/replacement-cases.service.js';
import {
  NothingOwedBack,
  recordLiability,
} from './payout-liability.service.js';
import {
  DROP_DAY_CORRECTED_NOTE,
  DROP_RULE_NOTE,
  DROP_RULE_REJECTED_NOTE,
  giveSeatRest,
  holdDroppedPayout,
  keepWholePayout,
  rejectDropRuleLiabilities,
  SEAT_DROP_RULE_NOTE,
} from './payout-sync.js';

/** What the drop payout rule did to the placement's vendor payout. */
export type DropPayoutOutcome =
  | { status: 'PROPOSED'; liabilityId: string }
  /** `FULL` rule, no vendor payout, a drop outside the case's period, or a live liability already. */
  | { status: 'NONE' }
  /** The rule takes nothing off (Pro rata on the last day, T-2546): the whole payout is kept (`keepWholePayout`). */
  | { status: 'KEPT_WHOLE' }
  /** The payout stands at nothing, was cancelled, or a liability was written meanwhile: the drop goes on without one. */
  | { status: 'SKIPPED' };

/**
 * The vendor side of a client's drop payout rule (T-2367, D-22367, Owner answer 2026-11-26), in the drop's transaction:
 * a drop after joining inside the replacement period presets the liability instead of Accounts picking it by hand.
 * `ZERO` proposes the whole payout back, `PRO_RATA` the share of the payout's period not served, `FULL` nothing. The
 * liability is `PROPOSED` (recorded by the mover, note `DROP_RULE_NOTE`) through the one writer `recordLiability`, so
 * the amount, the cap at what the payout stands at, the event and the claw-back notice are the manual record's; the
 * Owner or the vendor's Manager approves it on the existing path (an unpaid part is held back, a paid part becomes the
 * claw-back; nothing left owed cancels an unpaid payout). The window is the case's: the placement's clause as
 * `openReplacementCase` read it (the payout audit), so a payout with a shorter stored period, or none, still gets the
 * rule's liability whenever the drop opened a case. The client fee and its invoice are never touched.
 *
 * `seatJoiningId` names an earlier joining of the seat whose payout stands for it (T-2546, D-22546): the liability goes on
 * that payout, for the days and the period of the person who dropped. One with a live liability is settled, or being
 * decided, and is left alone.
 *
 * The caller runs this in a savepoint: a refusal of the write (nothing left, payout cancelled meanwhile, a second live
 * liability by the partial unique index) is `SKIPPED` and its writes are rolled back; any other error fails the drop.
 */
export async function presetDropLiability(
  tx: Prisma.TransactionClient,
  input: {
    rule: ClientDropPayoutRule;
    placement: DroppedPlacement;
    recordedBy: { id: string; agencyId: string };
    seatJoiningId?: string;
  },
): Promise<DropPayoutOutcome> {
  const liabilityRule = dropLiabilityRule(input.rule);
  if (!liabilityRule) return { status: 'NONE' };
  const { placement, seatJoiningId } = input;
  const payout = await tx.vendorPayout.findFirst({
    where: {
      joiningId: seatJoiningId ?? placement.joiningId,
      status: { not: 'CANCELLED' },
    },
    select: {
      id: true,
      liabilities: {
        where: { status: { not: 'REJECTED' } },
        select: { id: true },
      },
    },
  });
  if (!payout || payout.liabilities.length > 0) return { status: 'NONE' };
  // The period of the case the drop opened (the payout audit): `placement` is the clause `openReplacementCase` read, so
  // the case and the liability can never disagree. The payout's stored `replacementEndsOn` is not used or rewritten here:
  // it stays the raise's snapshot for the commission engine (T-995, D-390) and the manual record.
  const endsOn = replacementPeriodEnd(
    placement.joiningDay,
    placement.replacementDays,
  );
  if (
    !isInsideReplacementPeriod(placement.dropDay, placement.joiningDay, endsOn)
  ) {
    return { status: 'NONE' };
  }
  try {
    const liabilityId = await recordLiability(tx, {
      payoutId: payout.id,
      reason: 'DROPOUT',
      rule: liabilityRule,
      droppedOn: placement.dropDay,
      daysServed: daysBetween(placement.joiningDay, placement.dropDay),
      periodDays: daysBetween(placement.joiningDay, endsOn),
      note: seatJoiningId ? SEAT_DROP_RULE_NOTE : DROP_RULE_NOTE,
      recordedBy: input.recordedBy,
    });
    return { status: 'PROPOSED', liabilityId };
  } catch (error) {
    if (error instanceof NothingOwedBack) return { status: 'KEPT_WHOLE' };
    if (
      isUniqueViolation(error) ||
      error instanceof BadRequestException ||
      error instanceof ConflictException
    ) {
      return { status: 'SKIPPED' };
    }
    throw error;
  }
}

/** Why the rule's waiting liability on a dropped replacement's payout is worked out again (T-2545b). */
export const SEAT_REST_CHANGED_NOTE =
  "An earlier candidate of this position keeps less now, so the drop payout rule's liability is worked out again on the new amount.";

/** Who decides, and when: the recorder of what the rule proposes. */
type Decider = { id: string; agencyId: string; now: Date };

/** A drop inside the period with the client's rule for it. */
type RuledDrop = { rule: ClientDropPayoutRule; placement: DroppedPlacement };

/**
 * The drop of the person last in the seat when the client's drop rule decides it, or null when the client owes the fee all
 * the same (`BILLABLE_JOINING`: dropped after the period, or a Full client), so nothing comes off. The placement is the
 * clause `openReplacementCase` reads, the one source of the period, also when the case was cancelled by hand meanwhile: a
 * case it opens to answer is rolled back.
 */
async function ruledDropOf(
  tx: Prisma.TransactionClient,
  joiningId: string,
  by: Decider,
): Promise<RuledDrop | null> {
  const feeOwed = await tx.joining.count({
    where: { AND: [{ id: joiningId }, BILLABLE_JOINING] },
  });
  if (feeOwed > 0) return null;
  const { submission } = await tx.joining.findUniqueOrThrow({
    where: { id: joiningId },
    select: {
      submission: {
        select: {
          requirement: {
            select: { client: { select: { dropPayoutRule: true } } },
          },
        },
      },
    },
  });
  const opening = await inSavepoint(
    tx,
    'drop_case',
    () => openReplacementCase(tx, { id: joiningId }, by.id, by.now),
    () => false,
  );
  if (opening.status !== 'OPENED' && opening.status !== 'EXISTS') return null;
  return {
    rule: submission.requirement.client.dropPayoutRule,
    placement: opening.placement,
  };
}

/** Proposes the rule's liability on one payout of the seat and holds it, or keeps it whole: what the drop itself does. */
async function applyRule(
  tx: Prisma.TransactionClient,
  { rule, placement }: RuledDrop,
  by: Decider,
  seatJoiningId?: string,
): Promise<void> {
  const { status } = await inSavepoint(
    tx,
    'drop_payout',
    () =>
      presetDropLiability(tx, {
        rule,
        placement,
        recordedBy: by,
        ...(seatJoiningId && { seatJoiningId }),
      }),
    (result) => result.status === 'PROPOSED',
  );
  const joiningId = seatJoiningId ?? placement.joiningId;
  if (status === 'KEPT_WHOLE') {
    await keepWholePayout(tx, joiningId, by.id);
  } else if (status === 'PROPOSED') {
    await holdDroppedPayout(tx, joiningId, by.id, {
      ...(seatJoiningId && { earlier: 'PROPOSED' }),
    });
  }
}

/**
 * Whether a person rejected what the drop rule proposed on this payout for that drop: the liability recorded by hand since
 * is then their answer to the drop, and the seat pays what it leaves. The system's own rejections do not count.
 */
async function answeredByHand(
  tx: Prisma.TransactionClient,
  payoutId: string,
  { placement }: RuledDrop,
): Promise<boolean> {
  const answered = await tx.vendorPayoutLiability.count({
    where: {
      payoutId,
      status: 'REJECTED',
      note: SEAT_DROP_RULE_NOTE,
      droppedOn: toDbDate(placement.dropDay),
      decisionNote: {
        notIn: [DROP_RULE_REJECTED_NOTE, DROP_DAY_CORRECTED_NOTE],
      },
    },
  });
  return answered > 0;
}

/**
 * Settles the rest of the seat when a liability recorded by hand is approved after the replacement dropped (T-2545b,
 * D-22551), so that the seat pays what it would have paid had it been approved before the drop. A client who owes the fee
 * pays for the whole rest. Otherwise the rest is raised and gets the client's drop rule at once: proposed and held, as on
 * any drop. A payout of theirs paid in part before the link has the rule's liability already: one still waiting is worked
 * out again on the new amount; an approved one stands, and only what the rule leaves of the rest is added. The caller holds
 * the seat's locks (`lockSeatOf`).
 */
export async function settleRestAfterDrop(
  tx: Prisma.TransactionClient,
  seat: { payoutId: string; droppedJoiningId: string },
  by: Decider,
): Promise<void> {
  const { payoutId, droppedJoiningId } = seat;
  const drop = await ruledDropOf(tx, droppedJoiningId, by);
  if (!drop) {
    await giveSeatRest(tx, droppedJoiningId, by.id, { dropped: true });
    return;
  }
  const rule = dropLiabilityRule(drop.rule);
  if (!rule || (await answeredByHand(tx, payoutId, drop))) return;
  const settled = await tx.vendorPayoutLiability.count({
    where: {
      status: 'APPROVED',
      payout: { joiningId: droppedJoiningId, status: { not: 'CANCELLED' } },
    },
  });
  if (settled > 0) {
    const { joiningDay, dropDay, replacementDays } = drop.placement;
    await giveSeatRest(tx, droppedJoiningId, by.id, {
      dropped: true,
      settled: {
        rule,
        daysServed: daysBetween(joiningDay, dropDay),
        periodDays: daysBetween(
          joiningDay,
          replacementPeriodEnd(joiningDay, replacementDays),
        ),
      },
    });
    return;
  }
  await rejectDropRuleLiabilities(
    tx,
    { id: droppedJoiningId },
    by.id,
    SEAT_REST_CHANGED_NOTE,
  );
  await giveSeatRest(tx, droppedJoiningId, by.id, { dropped: true });
  await applyRule(tx, drop, by);
}

/**
 * Applies the client's drop rule to an earlier payout of the seat once a liability recorded by hand on it is rejected after
 * the replacement dropped (T-2545b, D-22551): the rule stepped aside for it at the drop (D-22546). Nothing comes off while
 * the client owes the fee. The caller holds the seat's locks (`lockSeatOf`).
 */
export async function applyRuleAfterRejection(
  tx: Prisma.TransactionClient,
  seat: { joiningId: string; droppedJoiningId: string },
  by: Decider,
): Promise<void> {
  const drop = await ruledDropOf(tx, seat.droppedJoiningId, by);
  if (drop) await applyRule(tx, drop, by, seat.joiningId);
}
