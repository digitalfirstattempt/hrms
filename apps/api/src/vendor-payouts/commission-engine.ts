import type {
  VendorCommissionEligibility,
  VendorPayoutApprovalState,
  VendorPayoutStatus,
} from '@fa/shared';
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
 * a cancelled payout is `CANCELLED`, a paid one `SETTLED`, one whose due day is after today is `NOT_YET_DUE`, any other is `ELIGIBLE`, which means only that the due day has come: client invoice and payment
 * state and the replacement period do not gate it yet (D-297, T-995). The replacement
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
  if (input.status === 'PAID') return 'SETTLED';
  return input.dueOn > today ? 'NOT_YET_DUE' : 'ELIGIBLE';
}

/** What the approval state reads of a payout (T-850, D-325). `dueOn` is `YYYY-MM-DD`. */
export type ApprovalInput = {
  status: VendorPayoutStatus;
  dueOn: string;
  approved: boolean;
  held: boolean;
};

/**
 * Where a payout stands in approval on `today` (T-850, F-117, D-325): `CANCELLED` and `PAID` by status; a held
 * `DUE` payout is `HELD`; an approved one `APPROVED`; any other is `ELIGIBLE` once its due day has come and
 * `PENDING` before. Never stored: the stored facts are the approval and hold columns.
 */
export function approvalOf(
  input: ApprovalInput,
  today: string,
): VendorPayoutApprovalState {
  if (input.status === 'CANCELLED') return 'CANCELLED';
  if (input.status === 'PAID') return 'PAID';
  if (input.held) return 'HELD';
  if (input.approved) return 'APPROVED';
  return input.dueOn > today ? 'PENDING' : 'ELIGIBLE';
}

/** The `where` that selects the payouts `approval` names on `today`; the Prisma twin of `approvalOf`. */
export function approvalWhere(
  approval: VendorPayoutApprovalState,
  today: string,
): Prisma.VendorPayoutWhereInput {
  const day = toDbDate(today);
  const open = { status: 'DUE', approvedAt: null, heldAt: null } as const;
  switch (approval) {
    case 'PENDING':
      return { ...open, dueOn: { gt: day } };
    case 'ELIGIBLE':
      return { ...open, dueOn: { lte: day } };
    case 'APPROVED':
      return { status: 'DUE', approvedAt: { not: null } };
    case 'HELD':
      return { status: 'DUE', heldAt: { not: null } };
    case 'PAID':
      return { status: 'PAID' };
    case 'CANCELLED':
      return { status: 'CANCELLED' };
  }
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
