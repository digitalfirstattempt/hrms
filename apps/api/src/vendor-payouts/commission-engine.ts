import type {
  VendorCommissionBlocker,
  VendorCommissionEligibility,
  VendorPayoutApprovalState,
  VendorPayoutStatus,
} from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import {
  replacementOverWhere,
  replacementPeriodOver,
  replacementPeriodOverFrom,
} from '../common/replacement-period.js';
import type { Prisma } from '../generated/prisma/client.js';
import { standingWhere } from '../invoices/invoice-totals.js';

/** What the engine reads of a payout row and what is known of its placement. Days are `YYYY-MM-DD`. */
export type CommissionInput = {
  status: VendorPayoutStatus;
  dueOn: string;
  /** The end of the replacement period the row was raised under; null when none is agreed. */
  replacementEndsOn: string | null;
  /** First day the placement's days in seat satisfy the agreement's minimum (T-1004, D-970); null = no minimum. */
  seatEligibleOn: string | null;
  /** The agreement's condition: wait for the client invoice to be paid (the vendor's standard terms always do). */
  clientPaidRequired: boolean;
  /** The placement's client invoice, in force, is paid in full (`standingOf` is `PAID`), whoever asks. */
  clientPaid: boolean;
  /** A replacement liability on the payout is proposed and not yet decided (T-851). */
  liabilityOpen: boolean;
};

export type CommissionResult = {
  eligibility: VendorCommissionEligibility;
  /** Why a `BLOCKED` payout is blocked; empty for every other state. */
  blockedBy: VendorCommissionBlocker[];
};

/**
 * Whether a payout's commission is safe to pay on `today` (T-849, F-116, D-297; T-995, D-390). A cancelled payout is
 * `CANCELLED`, a paid one `SETTLED`; a `DUE` one is `NOT_YET_DUE` while its due day or the end of its replacement
 * period is still ahead; once both have come it is `BLOCKED` when the client invoice is not paid in full or a liability
 * is undecided, and `ELIGIBLE` otherwise. Pure; `eligibilityWhere` and `commissionTotals` are its database twins:
 * change the three together; payout conditions of the agreement (T-1004, D-970) are inputs of all three (`test/vendor-commission-gating.e2e-spec.ts` fails when they differ).
 */
export function eligibilityOf(
  input: CommissionInput,
  today: string,
): CommissionResult {
  const none: VendorCommissionBlocker[] = [];
  if (input.status === 'CANCELLED') {
    return { eligibility: 'CANCELLED', blockedBy: none };
  }
  if (input.status === 'PAID')
    return { eligibility: 'SETTLED', blockedBy: none };
  if (
    input.dueOn > today ||
    (input.replacementEndsOn !== null &&
      !replacementPeriodOver(input.replacementEndsOn, today)) ||
    (input.seatEligibleOn !== null && input.seatEligibleOn > today)
  ) {
    return { eligibility: 'NOT_YET_DUE', blockedBy: none };
  }
  const blockedBy: VendorCommissionBlocker[] = [];
  if (input.clientPaidRequired && !input.clientPaid)
    blockedBy.push('CLIENT_NOT_PAID');
  if (input.liabilityOpen) blockedBy.push('LIABILITY_OPEN');
  return {
    eligibility: blockedBy.length === 0 ? 'ELIGIBLE' : 'BLOCKED',
    blockedBy,
  };
}

/**
 * The first day a payout's replacement period no longer keeps it `NOT_YET_DUE` (T-2439, D-22439); null when no
 * period is agreed. The screens show this day, never `replacementEndsOn`, so they follow `REPLACEMENT_LAST_DAY_INSIDE`.
 */
export function replacementOverFromOf(
  replacementEndsOn: string | null,
): string | null {
  return replacementEndsOn === null
    ? null
    : replacementPeriodOverFrom(replacementEndsOn);
}

/** What the approval state reads of a payout (T-850, D-325). `dueOn` is `YYYY-MM-DD`. */
export type ApprovalInput = {
  status: VendorPayoutStatus;
  /** The payout's commission is `ELIGIBLE` today (`eligibilityOf`, T-995). */
  eligible: boolean;
  approved: boolean;
  held: boolean;
};

/**
 * Where a payout stands in approval on `today` (T-850, F-117, D-325): `CANCELLED` and `PAID` by status; a held
 * `DUE` payout is `HELD`; an approved one `APPROVED`; any other is `ELIGIBLE` when its commission is (T-995, D-390: due,
 * replacement period over, client paid, no open liability) and `PENDING` before. Never stored: the stored facts are the approval and hold columns.
 */
export function approvalOf(
  input: ApprovalInput,
  today: string,
): VendorPayoutApprovalState {
  if (input.status === 'CANCELLED') return 'CANCELLED';
  if (input.status === 'PAID') return 'PAID';
  if (input.held) return 'HELD';
  if (input.approved) return 'APPROVED';
  return input.eligible ? 'ELIGIBLE' : 'PENDING';
}

/** The `where` that selects the payouts `approval` names on `today`; the Prisma twin of `approvalOf`. */
export function approvalWhere(
  approval: VendorPayoutApprovalState,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.VendorPayoutWhereInput {
  const open = { status: 'DUE', approvedAt: null, heldAt: null } as const;
  switch (approval) {
    case 'PENDING':
      return {
        ...open,
        NOT: eligibilityWhere('ELIGIBLE', today, fields),
      };
    case 'ELIGIBLE':
      return { ...open, ...eligibilityWhere('ELIGIBLE', today, fields) };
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

/** A `DUE` payout whose due day has come and whose replacement period is over (from the day after its end day, D-22439). */
function timeReachedWhere(day: Date): Prisma.VendorPayoutWhereInput {
  return {
    dueOn: { lte: day },
    AND: [
      {
        OR: [
          { replacementEndsOn: null },
          { replacementEndsOn: replacementOverWhere(day) },
        ],
      },
      { OR: [{ seatEligibleOn: null }, { seatEligibleOn: { lte: day } }] },
    ],
  };
}

/**
 * An invoice line in force on an invoice the client has paid in full with money (T-995, D-390): `ISSUED`, settled to
 * the total, and no credit note and no approved write-off on it. Credit notes, write-offs and deposit offsets all raise
 * `settledPaise` without cash arriving, and a sum of them against the total cannot be written in a Prisma `where`, so an
 * invoice that has been credited or written off is never counted as paid: such a payout stays `BLOCKED` until the
 * invoice is settled by hand (T-1210, T-1212). The one definition of "the client has paid".
 */
export function paidLineWhere(
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.InvoiceLineWhereInput {
  return {
    archivedAt: null,
    invoice: {
      AND: [
        standingWhere('PAID', today, fields),
        // Something was really owed after credits and write-offs (T-1212, D-946).
        { offsetPaise: { lt: fields.totalPaise } },
      ],
    },
  };
}

/** The placement's paid line is a joining line or a selection line on the same submission. */
function clientPaidWhere(
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.VendorPayoutWhereInput {
  const line = { some: paidLineWhere(today, fields) };
  return {
    OR: [
      { needsClientPaid: false },
      {
        joining: {
          OR: [{ invoiceLines: line }, { submission: { invoiceLines: line } }],
        },
      },
    ],
  };
}

const LIABILITY_OPEN_WHERE: Prisma.VendorPayoutWhereInput = {
  liabilities: { some: { status: 'PROPOSED' } },
};

/** The `where` that selects the payouts `eligibility` names on `today`; the Prisma twin of `eligibilityOf`. */
export function eligibilityWhere(
  eligibility: VendorCommissionEligibility,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.VendorPayoutWhereInput {
  const day = toDbDate(today);
  switch (eligibility) {
    case 'ELIGIBLE':
      return {
        status: 'DUE',
        AND: [
          timeReachedWhere(day),
          clientPaidWhere(today, fields),
          { NOT: LIABILITY_OPEN_WHERE },
        ],
      };
    case 'NOT_YET_DUE':
      return {
        status: 'DUE',
        NOT: timeReachedWhere(day),
      };
    case 'BLOCKED':
      return {
        status: 'DUE',
        AND: [
          timeReachedWhere(day),
          {
            OR: [{ NOT: clientPaidWhere(today, fields) }, LIABILITY_OPEN_WHERE],
          },
        ],
      };
    case 'SETTLED':
      return { status: 'PAID' };
    case 'CANCELLED':
      return { status: 'CANCELLED' };
  }
}
