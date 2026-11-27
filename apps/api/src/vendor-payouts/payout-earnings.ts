import type { VendorPayoutKind } from '@fa/shared';
import { releaseSchedule, type InvoiceReceipt } from './payout-release.js';

/** The five buckets of `EarningsSummaryResponse`, without the day (T-2155, D-22155c). */
export type EarningsBuckets = {
  expectedPaise: number;
  receivedPaise: number;
  duePaise: number;
  overduePaise: number;
  heldPaise: number;
  /** Signed net of approved adjustments, clawbacks and liabilities (T-2304); beside the buckets, not one of them. */
  adjustedPaise: number;
};

export function emptyBuckets(): EarningsBuckets {
  return {
    expectedPaise: 0,
    receivedPaise: 0,
    duePaise: 0,
    overduePaise: 0,
    heldPaise: 0,
    adjustedPaise: 0,
  };
}

/** One vendor payout as the buckets read it, with its placement's client invoice (null = not invoiced yet). */
export type PayoutForEarnings = {
  status: 'DUE' | 'PAID' | 'CANCELLED';
  heldAt: Date | null;
  kind: VendorPayoutKind;
  basisPoints: number | null;
  amountPaise: number;
  adjustmentPaise: number;
  /** The approved liability's claw-back still to recover (T-2304); 0 when none or recovered. */
  openClawbackPaise?: number;
  paidPaise: number;
  /** The payout's own due day (joining + the vendor's payout days), `YYYY-MM-DD`. */
  dueOn: string;
  /** The day the seat minimum is met (T-1004), `YYYY-MM-DD`; null = none. */
  seatEligibleOn: string | null;
  /** Whether the terms make the payout wait for the client to pay (T-1004). */
  needsClientPaid: boolean;
  invoice: {
    totalPaise: number;
    offsetPaise: number;
    receipts: readonly InvoiceReceipt[];
  } | null;
};

/**
 * Adds one payout to the vendor's buckets (T-2155, D-22155c): what is paid is received; what is still owed is held when the
 * payout is on hold, else split by the client's receipts (`releaseSchedule`, the same release the pay cap reads): the part
 * no receipt has released yet is expected, the released and unpaid part is overdue once the latest of its receipt's due
 * day (receipt plus 7 days), the payout's own due day and its seat day is before `today`, and due otherwise. A payout
 * that does not wait for the client and has no client invoice yet has no cap (`releasedNow` is null), so all it owes is
 * due or overdue by its own due and seat days. Payments are set against the earliest releases first. A cancelled payout
 * counts nowhere. `adjustedPaise` is the signed adjustment plus the open claw-back taken off, over every live payout (T-2304).
 */
export function addPayout(
  buckets: EarningsBuckets,
  payout: PayoutForEarnings,
  today: string,
): void {
  if (payout.status === 'CANCELLED') return;
  buckets.adjustedPaise +=
    payout.adjustmentPaise - Math.max(0, payout.openClawbackPaise ?? 0);
  const paid = Math.max(0, payout.paidPaise);
  buckets.receivedPaise += paid;
  if (payout.status === 'PAID') return;
  const owed = payout.amountPaise + payout.adjustmentPaise;
  const open = Math.max(0, owed - paid);
  if (open === 0) return;
  if (payout.heldAt) {
    buckets.heldPaise += open;
    return;
  }
  // The payout's own days: nothing is late before both have passed, whatever the client paid.
  const ownDay = laterDay(payout.dueOn, payout.seatEligibleOn);
  if (!payout.invoice && !payout.needsClientPaid) {
    if (ownDay < today) buckets.overduePaise += open;
    else buckets.duePaise += open;
    return;
  }
  const releases = payout.invoice
    ? releaseSchedule(owed, payout.invoice, payout.invoice.receipts, payout)
    : [];
  const released = Math.min(owed, releases.at(-1)?.cumulativePaise ?? 0);
  const unpaidReleased = Math.max(0, released - paid);
  let lateReleased = 0;
  for (const r of releases) {
    if (laterDay(r.dueOn, ownDay) < today)
      lateReleased = Math.max(lateReleased, r.cumulativePaise);
  }
  const overdue = Math.min(
    unpaidReleased,
    Math.max(0, Math.min(owed, lateReleased) - paid),
  );
  buckets.expectedPaise += open - unpaidReleased;
  buckets.overduePaise += overdue;
  buckets.duePaise += unpaidReleased - overdue;
}

/**
 * Whether any of a payout is due or overdue on `today` by the buckets above (T-2396): the one rule behind the Payouts
 * page's Due and Overdue tiles and the "Payout eligible" step of a submission's timeline, so the two cannot disagree.
 * False while all that is owed is still expected (the client has not paid for it), on hold, paid or cancelled.
 */
export function payoutEligible(
  payout: PayoutForEarnings,
  today: string,
): boolean {
  const buckets = emptyBuckets();
  addPayout(buckets, payout, today);
  return buckets.duePaise + buckets.overduePaise > 0;
}

/** The later of two `YYYY-MM-DD` days; a null second day is ignored. */
function laterDay(a: string, b: string | null): string {
  return b !== null && b > a ? b : a;
}
