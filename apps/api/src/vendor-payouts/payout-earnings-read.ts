import { fromDbDate } from '../common/date-only.js';
import { replacementLines, seatLine } from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  payoutStanding,
  type PayoutForEarnings,
  type PayoutStanding,
} from './payout-earnings.js';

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
  replacementEndsOn: true,
  needsClientPaid: true,
  // The one live liability: a proposed one keeps the payout Expected (T-2508); an approved one's claw-back still to recover counts in `adjustedPaise` (T-2304).
  liabilities: {
    where: {
      OR: [{ status: 'PROPOSED' }, { status: 'APPROVED', recoveredAt: null }],
    },
    take: 1,
    select: { status: true, clawbackPaise: true },
  },
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: { select: { invoiceLines: EARNINGS_LINE } },
      replacementCases: replacementLines(EARNINGS_LINE),
    },
  },
} satisfies Prisma.VendorPayoutSelect;

export type EarningsRow = Prisma.VendorPayoutGetPayload<{
  select: typeof EARNINGS_SELECT;
}>;

/** One `EARNINGS_SELECT` row as `addPayout` and `payoutStanding` read it: days as `YYYY-MM-DD`, the seat's one invoice (`seatLine`). */
export function earningsPayout(row: EarningsRow): PayoutForEarnings {
  const line = seatLine(row.joining);
  const liability = row.liabilities[0];
  return {
    ...row,
    openClawbackPaise:
      liability?.status === 'APPROVED' ? (liability.clawbackPaise ?? 0) : 0,
    liabilityOpen: liability?.status === 'PROPOSED',
    dueOn: fromDbDate(row.dueOn),
    seatEligibleOn: row.seatEligibleOn ? fromDbDate(row.seatEligibleOn) : null,
    replacementEndsOn: row.replacementEndsOn
      ? fromDbDate(row.replacementEndsOn)
      : null,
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

/**
 * The standing (`payoutStanding`) of each payout in `ids` that `where` allows (T-2412, T-2507), by payout id. `ids` is one
 * page, so the read is bounded. The client invoice is read whoever asks: release is a fact of the payout, and only the
 * bucket and day leave the API.
 */
export async function readPayoutStandings(
  db: Pick<Prisma.TransactionClient, 'vendorPayout'>,
  where: Prisma.VendorPayoutWhereInput,
  ids: readonly string[],
  today: string,
): Promise<Map<string, PayoutStanding>> {
  if (ids.length === 0) return new Map();
  const rows = await db.vendorPayout.findMany({
    where: { AND: [where, { id: { in: [...ids] } }] },
    select: EARNINGS_SELECT,
  });
  return new Map(
    rows.map((row) => [row.id, payoutStanding(earningsPayout(row), today)]),
  );
}
