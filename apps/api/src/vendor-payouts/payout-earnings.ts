import type {
  VendorEarningsBucket,
  VendorPayoutKind,
  VendorPayoutWait,
} from '@fa/shared';
import {
  replacementPeriodOver,
  replacementPeriodOverFrom,
} from '../common/replacement-period.js';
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

/** What decides from which day a payout can be paid, whatever the client paid. Days are `YYYY-MM-DD`. */
export type PayoutOwnDays = {
  /** The payout's own due day (joining + the vendor's payout days). */
  dueOn: string;
  /** The day the seat minimum is met (T-1004); null = none. */
  seatEligibleOn: string | null;
  /** The end of the replacement period the payout was raised under; null = none. */
  replacementEndsOn: string | null;
  /** A replacement liability on the payout is proposed and not decided yet (T-851). */
  liabilityOpen: boolean;
};

/** The first day nothing of the payout's own keeps it back: its due day, its seat day and the day its replacement period is over (D-390). */
export function payoutOwnDay(p: Omit<PayoutOwnDays, 'liabilityOpen'>): string {
  return laterDay(
    laterDay(p.dueOn, p.seatEligibleOn),
    p.replacementEndsOn === null
      ? null
      : replacementPeriodOverFrom(p.replacementEndsOn),
  );
}

/**
 * Why nothing of a payout is due on `today`, even what the client paid for (T-2508, D-22508c, over D-390): a liability is
 * being decided, or the replacement period still runs. Null when neither holds. While it is set the payout is Expected.
 */
export function payoutBlockedBy(
  p: Pick<PayoutOwnDays, 'replacementEndsOn' | 'liabilityOpen'>,
  today: string,
): Exclude<VendorPayoutWait, 'CLIENT'> | null {
  if (p.liabilityOpen) return 'REVIEW';
  if (
    p.replacementEndsOn !== null &&
    !replacementPeriodOver(p.replacementEndsOn, today)
  )
    return 'REPLACEMENT_PERIOD';
  return null;
}

/** The one status of money split over the buckets: the most pressing wins, and nothing left owed is Received. */
export function pressingBucket(b: EarningsBuckets): VendorEarningsBucket {
  if (b.overduePaise > 0) return 'OVERDUE';
  if (b.duePaise > 0) return 'DUE';
  if (b.heldPaise > 0) return 'HELD';
  return b.expectedPaise > 0 ? 'EXPECTED' : 'RECEIVED';
}

/** One vendor payout as the buckets read it, with its placement's client invoice (null = not invoiced yet). */
export type PayoutForEarnings = PayoutOwnDays & {
  status: 'DUE' | 'PAID' | 'CANCELLED';
  heldAt: Date | null;
  kind: VendorPayoutKind;
  basisPoints: number | null;
  amountPaise: number;
  adjustmentPaise: number;
  /** The approved liability's claw-back still to recover (T-2304); 0 when none or recovered. */
  openClawbackPaise?: number;
  paidPaise: number;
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
 * day (receipt plus 7 days) and the payout's own day (`payoutOwnDay`) is before `today`, and due otherwise. While the
 * replacement period runs or a liability is undecided (`payoutBlockedBy`) all it owes is expected (T-2508). A payout
 * that does not wait for the client and has no client invoice yet has no cap (`releasedNow` is null), so all it owes is
 * due or overdue by its own day. Payments are set against the earliest releases first. A cancelled payout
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
  if (payoutBlockedBy(payout, today)) {
    buckets.expectedPaise += open;
    return;
  }
  // The payout's own day: nothing is late before it has passed, whatever the client paid.
  const ownDay = payoutOwnDay(payout);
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

/** Where a payout stands on a day, how much of it can be paid now and what the rest waits for. */
export type PayoutStanding = {
  /** The earnings figure it counts in; null when cancelled. */
  bucket: VendorEarningsBucket | null;
  /**
   * `YYYY-MM-DD` the released, unpaid part falls due: while DUE or OVERDUE, and while EXPECTED only because the
   * replacement period still runs. Null when no day is known (waits for the client or a review) or nothing is left.
   */
  payableOn: string | null;
  /** The part that is due or overdue now; 0 while nothing is. */
  payablePaise: number;
  /** The part still owed that is not due yet; 0 when held, settled or all due. */
  expectedPaise: number;
  /** What `expectedPaise` waits for; null when it is 0. */
  waitsFor: VendorPayoutWait | null;
};

/** The standing of a cancelled payout, or of one that was not read: nothing is due and nothing is expected. */
export const NO_STANDING: PayoutStanding = {
  bucket: null,
  payableOn: null,
  payablePaise: 0,
  expectedPaise: 0,
  waitsFor: null,
};

/**
 * The one status, due day and split of a payout every page shows (T-2412, T-2507, T-2508): Payouts, vendor Lineups and the
 * staff payouts. The bucket is `addPayout` on this payout alone, the rule the earnings figures add up, so a row and the
 * figures cannot disagree; split across several, the most pressing wins: Overdue, Due, Held, Expected; nothing left owed
 * is Received. The due day is the later of the payout's own day (`payoutOwnDay`) and the due day of the first receipt
 * whose release is not paid yet.
 */
export function payoutStanding(
  payout: PayoutForEarnings,
  today: string,
): PayoutStanding {
  if (payout.status === 'CANCELLED') return NO_STANDING;
  const b = emptyBuckets();
  addPayout(b, payout, today);
  const bucket = pressingBucket(b);
  const fallsDueOn = releasedDueOn(payout);
  // Nothing the client paid for is left to pay: the client's next payment comes first, whatever else holds it.
  const waitsFor =
    b.expectedPaise === 0
      ? null
      : fallsDueOn === null || bucket !== 'EXPECTED'
        ? 'CLIENT'
        : (payoutBlockedBy(payout, today) ?? 'CLIENT');
  const dayKnown =
    bucket === 'OVERDUE' ||
    bucket === 'DUE' ||
    waitsFor === 'REPLACEMENT_PERIOD';
  return {
    bucket,
    payableOn: dayKnown ? fallsDueOn : null,
    payablePaise: b.overduePaise + b.duePaise,
    expectedPaise: b.expectedPaise,
    waitsFor,
  };
}

/** The day the first released part not paid yet falls due by the client's receipts and the payout's own day; null when nothing is released. */
function releasedDueOn(payout: PayoutForEarnings): string | null {
  const ownDay = payoutOwnDay(payout);
  if (!payout.invoice) return payout.needsClientPaid ? null : ownDay;
  const unpaid = releaseSchedule(
    payout.amountPaise + payout.adjustmentPaise,
    payout.invoice,
    payout.invoice.receipts,
  ).find((r) => r.cumulativePaise > Math.max(0, payout.paidPaise));
  return unpaid ? laterDay(ownDay, unpaid.dueOn) : null;
}

/** The later of two `YYYY-MM-DD` days; a null second day is ignored. */
export function laterDay(a: string, b: string | null): string {
  return b !== null && b > a ? b : a;
}
