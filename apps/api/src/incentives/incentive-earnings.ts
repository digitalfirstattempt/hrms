import type { EarningsBuckets } from '../vendor-payouts/payout-earnings.js';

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
 * expected; any other unpaid one (client paid, or a slab month) is overdue once its due day is before `today`, else due.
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
