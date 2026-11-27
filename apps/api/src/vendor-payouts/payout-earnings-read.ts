import { fromDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PayoutForEarnings } from './payout-earnings.js';

/** The placement's live client invoice with its receipts, for the release (T-1711). */
export const EARNINGS_LINE = {
  where: { archivedAt: null },
  select: {
    invoice: {
      select: {
        totalPaise: true,
        offsetPaise: true,
        payments: {
          where: { archivedAt: null },
          select: { receivedOn: true, amountPaise: true, tdsPaise: true },
          // Far more receipts than one invoice is paid in.
          take: 500,
        },
      },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * What the earnings buckets read of one payout (T-2155): the Payouts page's tiles and a submission's "Payout
 * eligible" step (T-2396) read the same columns, so they cannot disagree.
 */
export const EARNINGS_SELECT = {
  id: true,
  status: true,
  heldAt: true,
  kind: true,
  basisPoints: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  dueOn: true,
  seatEligibleOn: true,
  needsClientPaid: true,
  // The approved liability's claw-back still to recover counts in `adjustedPaise` (T-2304).
  liabilities: {
    where: { status: 'APPROVED', recoveredAt: null },
    take: 1,
    select: { clawbackPaise: true },
  },
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: { select: { invoiceLines: EARNINGS_LINE } },
    },
  },
} satisfies Prisma.VendorPayoutSelect;

export type EarningsRow = Prisma.VendorPayoutGetPayload<{
  select: typeof EARNINGS_SELECT;
}>;

/** One `EARNINGS_SELECT` row as `addPayout` and `payoutEligible` read it: days as `YYYY-MM-DD`, the joining's invoice else the submission's. */
export function earningsPayout(row: EarningsRow): PayoutForEarnings {
  const line =
    row.joining.invoiceLines[0] ?? row.joining.submission.invoiceLines[0];
  return {
    ...row,
    openClawbackPaise: row.liabilities[0]?.clawbackPaise ?? 0,
    dueOn: fromDbDate(row.dueOn),
    seatEligibleOn: row.seatEligibleOn ? fromDbDate(row.seatEligibleOn) : null,
    invoice: line
      ? {
          totalPaise: line.invoice.totalPaise,
          offsetPaise: line.invoice.offsetPaise,
          receipts: line.invoice.payments.map((p) => ({
            receivedOn: fromDbDate(p.receivedOn),
            paise: p.amountPaise + p.tdsPaise,
          })),
        }
      : null,
  };
}
