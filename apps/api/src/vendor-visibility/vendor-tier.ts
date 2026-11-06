import type { VendorVisibilityTier } from '@fa/shared';
import { successPercent } from '../vendors/vendor-performance.service.js';

/** The Owner's rule (T-883, D-360), read from the `vendorVisibility.*` settings. */
export type VisibilityRule = {
  enabled: boolean;
  headStartHours: number;
  minSuccessPercent: number;
  minSupplied: number;
};

export type TierInput = { supplied: number; placed: number };

/**
 * A vendor's tier under the rule (D-360): priority when it supplied at least `minSupplied`
 * candidates and its success rate (`successPercent`, the Vendor performance page's number, D-049)
 * reaches `minSuccessPercent`. Everyone else, new vendors included, is standard. The tier is
 * computed even when the rule is off, so the Owner can see what turning it on would do.
 */
export function tierOf(
  rule: VisibilityRule,
  score: TierInput | undefined,
): VendorVisibilityTier {
  if (!score || score.supplied < rule.minSupplied) return 'STANDARD';
  const rate = successPercent(score.placed, score.supplied);
  return rate !== null && rate >= rule.minSuccessPercent
    ? 'PRIORITY'
    : 'STANDARD';
}

/** Standard vendors see a published job once this moment has passed; `null` = no window for this vendor. */
export function cutoffFor(
  rule: VisibilityRule,
  tier: VendorVisibilityTier,
  now: Date,
): Date | null {
  if (!rule.enabled || tier === 'PRIORITY') return null;
  return new Date(now.getTime() - rule.headStartHours * 3_600_000);
}
