import { BadRequestException, ConflictException } from '@nestjs/common';
import { dropLiabilityRule, type ClientDropPayoutRule } from '@fa/shared';
import { daysBetween, fromDbDate } from '../common/date-only.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { isInsideReplacementPeriod } from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { DroppedPlacement } from '../replacement-cases/replacement-cases.service.js';
import { recordLiability } from './payout-liability.service.js';
import { DROP_RULE_NOTE } from './payout-sync.js';

/** What the drop payout rule did to the placement's vendor payout. */
export type DropPayoutOutcome =
  | { status: 'PROPOSED'; liabilityId: string }
  /** `FULL` rule, no vendor payout, a payout with no period or one the drop is past, or a live liability already. */
  | { status: 'NONE' }
  /** The payout stands at nothing, was cancelled, or a liability was written meanwhile: the drop goes on without one. */
  | { status: 'SKIPPED' };

/**
 * The vendor side of a client's drop payout rule (T-2367, D-22367, Owner answer 2026-11-26), in the drop's transaction:
 * a drop after joining inside the replacement period presets the liability instead of Accounts picking it by hand.
 * `ZERO` proposes the whole payout back, `PRO_RATA` the share of the payout's period not served, `FULL` nothing. The
 * liability is `PROPOSED` (recorded by the mover, note `DROP_RULE_NOTE`) through the one writer `recordLiability`, so
 * the amount, the cap at what the payout stands at, the event and the claw-back notice are the manual record's; the
 * Owner or the vendor's Manager approves it on the existing path (an unpaid part is held back, a paid part becomes the
 * claw-back; nothing left owed cancels an unpaid payout). The window is the payout's stored `replacementEndsOn`, like
 * the manual record. The client fee and its invoice are never touched.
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
  },
): Promise<DropPayoutOutcome> {
  const liabilityRule = dropLiabilityRule(input.rule);
  if (!liabilityRule) return { status: 'NONE' };
  const { placement } = input;
  const payout = await tx.vendorPayout.findFirst({
    where: {
      joiningId: placement.joiningId,
      status: { not: 'CANCELLED' },
      replacementEndsOn: { not: null },
    },
    select: {
      id: true,
      replacementEndsOn: true,
      liabilities: {
        where: { status: { not: 'REJECTED' } },
        select: { id: true },
      },
    },
  });
  if (!payout?.replacementEndsOn || payout.liabilities.length > 0) {
    return { status: 'NONE' };
  }
  const endsOn = fromDbDate(payout.replacementEndsOn);
  // The manual record's window: from the joining day to the stored end (the end day inside, T-2439, D-22439).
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
      note: DROP_RULE_NOTE,
      recordedBy: input.recordedBy,
    });
    return { status: 'PROPOSED', liabilityId };
  } catch (error) {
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
