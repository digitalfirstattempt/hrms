import type {
  VendorCommissionEligibility,
  VendorPayoutStatus,
} from '@fa/shared';
import { payoutOutstandingPaise } from '@fa/shared';
import { addDays, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/** What the engine reads of a payout row and its vendor. Days are `YYYY-MM-DD`. */
export type CommissionInput = {
  status: VendorPayoutStatus;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  dueOn: string;
  joiningDate: string;
  /** The vendor's replacement period in days; null when none is agreed. */
  replacementDays: number | null;
};

export type CommissionResult = {
  eligibility: VendorCommissionEligibility;
  /** Joining date plus the replacement days; null when the vendor has none. Shown, it never blocks eligibility. */
  replacementEndsOn: string | null;
};

/**
 * Whether a payout's commission can be paid on `today` (T-849, F-116, D-297, D-298). The amount itself is
 * `payoutAmountPaise`, fixed when the payout is raised; this decides eligibility from it, all in integer paise:
 * a cancelled payout is `CANCELLED`, one with nothing owed (paid, or adjusted down to what was paid) is
 * `SETTLED`, one whose due day is after today is `NOT_YET_DUE`, any other is `ELIGIBLE`. The replacement
 * period is reported, not applied: holds and approval belong to T-850, liability to T-851.
 */
export function commissionOf(
  input: CommissionInput,
  today: string,
): CommissionResult {
  const replacementEndsOn =
    input.replacementDays === null
      ? null
      : addDays(input.joiningDate, input.replacementDays);
  return { eligibility: eligibilityOf(input, today), replacementEndsOn };
}

function eligibilityOf(
  input: CommissionInput,
  today: string,
): VendorCommissionEligibility {
  if (input.status === 'CANCELLED') return 'CANCELLED';
  if (input.status === 'PAID' || payoutOutstandingPaise(input) <= 0) {
    return 'SETTLED';
  }
  return input.dueOn > today ? 'NOT_YET_DUE' : 'ELIGIBLE';
}

/** The `where` that selects the payouts `eligibility` names on `today`; the same rule as `commissionOf` for a `DUE` row. */
export function eligibilityWhere(
  eligibility: VendorCommissionEligibility,
  today: string,
): Prisma.VendorPayoutWhereInput {
  const day = toDbDate(today);
  switch (eligibility) {
    case 'ELIGIBLE':
      return { status: 'DUE', dueOn: { lte: day } };
    case 'NOT_YET_DUE':
      return { status: 'DUE', dueOn: { gt: day } };
    case 'SETTLED':
      return { status: 'PAID' };
    case 'CANCELLED':
      return { status: 'CANCELLED' };
  }
}
