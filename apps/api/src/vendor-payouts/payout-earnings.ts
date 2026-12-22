import type { VendorEarningsBucket, VendorPayoutKind } from '@fa/shared';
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
    ? releaseSchedule(owed, payout.invoice, payout.invoice.receipts)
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

/** Where a payout stands on a day, and the day its next released part falls due. */
export type PayoutStanding = {
  /** The earnings figure it counts in; null when cancelled. */
  bucket: VendorEarningsBucket | null;
  /** `YYYY-MM-DD`, only while DUE or OVERDUE; null when nothing is payable (expected, held, paid, cancelled). */
  payableOn: string | null;
};

/**
 * The one status and due day of a payout every page shows (T-2412, T-2507): Payouts, vendor Lineups and the staff
 * payouts. The bucket is `addPayout` on this payout alone, the rule the earnings figures add up, so a row and the figures
 * cannot disagree; split across several, the most pressing wins: Overdue, Due, Held, Expected; nothing left owed is
 * Received. The due day is the later of the payout's own days (due and seat) and the due day of the first receipt whose
 * release is not paid yet.
 */
export function payoutStanding(
  payout: PayoutForEarnings,
  today: string,
): PayoutStanding {
  if (payout.status === 'CANCELLED') return { bucket: null, payableOn: null };
  const b = emptyBuckets();
  addPayout(b, payout, today);
  if (b.overduePaise + b.duePaise > 0) {
    const ownDay = laterDay(payout.dueOn, payout.seatEligibleOn);
    const unpaid = payout.invoice
      ? releaseSchedule(
          payout.amountPaise + payout.adjustmentPaise,
          payout.invoice,
          payout.invoice.receipts,
        ).find((r) => r.cumulativePaise > Math.max(0, payout.paidPaise))
      : undefined;
    return {
      bucket: b.overduePaise > 0 ? 'OVERDUE' : 'DUE',
      payableOn: laterDay(ownDay, unpaid?.dueOn ?? null),
    };
  }
  const bucket =
    b.heldPaise > 0 ? 'HELD' : b.expectedPaise > 0 ? 'EXPECTED' : 'RECEIVED';
  return { bucket, payableOn: null };
}

/** The later of two `YYYY-MM-DD` days; a null second day is ignored. */
function laterDay(a: string, b: string | null): string {
  return b !== null && b > a ? b : a;
}
