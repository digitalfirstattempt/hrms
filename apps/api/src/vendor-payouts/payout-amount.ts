import { MAX_PAYOUT_BASIS_POINTS, type VendorPayoutKind } from '@fa/shared';
import { addDays } from '../common/date-only.js';

/** The terms that decide a payout's amount: a vendor's, or the copy a payout row holds. */
export type PayoutRate = {
  kind: VendorPayoutKind;
  basisPoints: number | null;
  flatPaise: number | null;
};

/**
 * What a placement pays the vendor, in integer paise (T-702, D-100). A flat payout is its amount.
 * A percent payout is the offered annual CTC times the basis points over 10,000, rounded half up
 * to the paisa; `null` when it is a percent payout and the CTC is not known (the caller refuses
 * with a sentence naming the candidate). CTC is at most about 2.1 billion paise (Int) and basis
 * points at most 10,000, so the product stays far below 2^53. The one place a payout is worked
 * out: never compute it another way, and never in the web app.
 */
export function payoutAmountPaise(
  rate: PayoutRate,
  ctcPaise: number | null,
): number | null {
  if (rate.kind === 'FLAT') return rate.flatPaise;
  if (rate.basisPoints === null || ctcPaise === null) return null;
  return Math.floor(
    (ctcPaise * rate.basisPoints + MAX_PAYOUT_BASIS_POINTS / 2) /
      MAX_PAYOUT_BASIS_POINTS,
  );
}

/** The day a payout falls due: the joining date plus the vendor's payout days (`YYYY-MM-DD`). */
export function payoutDueOn(joiningDay: string, payoutDays: number): string {
  return addDays(joiningDay, payoutDays);
}
