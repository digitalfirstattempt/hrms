import { BadRequestException, ConflictException } from '@nestjs/common';
import { dropLiabilityRule, type ClientDropPayoutRule } from '@fa/shared';
import { daysBetween } from '../common/date-only.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import {
  isInsideReplacementPeriod,
  replacementPeriodEnd,
} from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { DroppedPlacement } from '../replacement-cases/replacement-cases.service.js';
import {
  NothingOwedBack,
  recordLiability,
} from './payout-liability.service.js';
import { DROP_RULE_NOTE, SEAT_DROP_RULE_NOTE } from './payout-sync.js';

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
