import type { VendorEarningsBucket } from '@fa/shared';
import { fromDbDate } from '../common/date-only.js';
import { replacementLines, seatLine } from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  emptyBuckets,
  pressingBucket,
  type EarningsBuckets,
} from '../vendor-payouts/payout-earnings.js';
import { percentOfFeePaise, receivedFeePaise } from './incentive-amount.js';

/** One incentive as the buckets read it (T-2155). `clientPaid` is null for a slab row, which has no one joining. */
export type IncentiveForEarnings = {
  status: string;
  heldAt: Date | null;
  amountPaise: number;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  clientPaid: boolean | null;
};

/**
 * Adds one of a person's own incentives to their buckets (T-2155, Excel FLOW-049, D-22155c): paid is received; an unpaid
 * one on hold is held; an unpaid joining incentive whose client invoice is not paid in full yet (or not raised) is
 * expected, except a receipt row (`receiptOn`, T-2333), which is always the client's money in hand; any other unpaid one (client paid, or a slab month) is overdue once its due day is before `today`, else due.
 * Rejected, cancelled and lapsed incentives count nowhere.
 */
export function addIncentive(
  buckets: EarningsBuckets,
  incentive: IncentiveForEarnings,
  today: string,
): void {
  const amount = incentive.amountPaise;
  if (incentive.status === 'PAID') {
    buckets.receivedPaise += amount;
    return;
  }
  if (incentive.status !== 'PENDING' && incentive.status !== 'APPROVED') {
    return;
  }
  if (incentive.heldAt) buckets.heldPaise += amount;
  else if (incentive.clientPaid === false) buckets.expectedPaise += amount;
  else if (incentive.dueOn < today) buckets.overduePaise += amount;
  else buckets.duePaise += amount;
}

/** Whether an invoice counts as paid by the client: settled in full with something really owed (`paidLineWhere`, D-946). */
export function invoicePaid(invoice: {
  totalPaise: number;
  settledPaise: number;
  offsetPaise: number;
}): boolean {
  return (
    invoice.settledPaise >= invoice.totalPaise &&
    invoice.offsetPaise < invoice.totalPaise
  );
}

/** The placement's live client invoice line, for whether the client has paid (T-2155). */
const EARNINGS_LINE = {
  where: { archivedAt: null, invoice: { status: 'ISSUED' } },
  select: {
    invoice: {
      select: { totalPaise: true, settledPaise: true, offsetPaise: true },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/** What the buckets read of one incentive: My incentives' figures and the staff Lineups due day read the same columns (T-2508). */
export const INCENTIVE_EARNINGS_SELECT = {
  id: true,
  status: true,
  heldAt: true,
  amountPaise: true,
  dueOn: true,
  receiptOn: true,
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: { select: { invoiceLines: EARNINGS_LINE } },
      replacementCases: replacementLines(EARNINGS_LINE),
    },
  },
} satisfies Prisma.IncentiveSelect;

/** One `INCENTIVE_EARNINGS_SELECT` row as `addIncentive` reads it. */
export function earningsIncentive(
  row: Prisma.IncentiveGetPayload<{ select: typeof INCENTIVE_EARNINGS_SELECT }>,
): IncentiveForEarnings {
  const line = row.joining ? seatLine(row.joining) : undefined;
  return {
    status: row.status,
    heldAt: row.heldAt,
    amountPaise: row.amountPaise,
    dueOn: fromDbDate(row.dueOn),
    // A receipt row is client money already received, whatever the rest of the invoice is (T-2333).
    clientPaid: row.receiptOn
      ? true
      : row.joining
        ? line !== undefined && invoicePaid(line.invoice)
        : null,
  };
}

/** Several incentives of one joining as one line of money (T-2508). */
export type IncentivesStanding = {
  amountPaise: number;
  /** The most pressing figure they count in, as on My incentives; null with no live incentive. */
  bucket: VendorEarningsBucket | null;
  /** The earliest due day of those due or overdue; null while they only wait, are on hold or are paid. */
  dueOn: string | null;
};

/** Where live incentives stand together on `today`, by `addIncentive`: the rule of My incentives' figures (T-2508, D-22508c). */
export function incentivesStanding(
  incentives: readonly IncentiveForEarnings[],
  today: string,
): IncentivesStanding {
  const all = emptyBuckets();
  let amountPaise = 0;
  let dueOn: string | null = null;
  for (const incentive of incentives) {
    amountPaise += incentive.amountPaise;
    addIncentive(all, incentive, today);
    const own = emptyBuckets();
    addIncentive(own, incentive, today);
    if (
      own.duePaise + own.overduePaise > 0 &&
      (dueOn === null || incentive.dueOn < dueOn)
    ) {
      dueOn = incentive.dueOn;
    }
  }
  return {
    amountPaise,
    bucket: incentives.length === 0 ? null : pressingBucket(all),
    dueOn,
  };
}

/**
 * What a receipts-basis rule has still to pay on a joining as the client collects (T-2222, D-22222; T-2333, D-22333):
 * the rule's share of the invoice line's fee less the share of what is already received (`receivedFeePaise`), so it
 * shows as expected until the client pays. The received share is released per receipt (`receiptsReleaseSchedule`), not
 * counted here. A paid invoice gives 0, and so does one its credit notes and write-offs cleared, since nothing more will
 * be received on it.
 */
export function receiptsForecastPaise(
  linePaise: number,
  invoice: { totalPaise: number; settledPaise: number; offsetPaise: number },
  basisPoints: number,
): number {
  if (linePaise < 1 || invoice.settledPaise >= invoice.totalPaise) return 0;
  if (invoice.offsetPaise >= invoice.totalPaise) return 0;
  return Math.max(
    0,
    percentOfFeePaise(linePaise, basisPoints) -
      percentOfFeePaise(receivedFeePaise(linePaise, invoice), basisPoints),
  );
}
