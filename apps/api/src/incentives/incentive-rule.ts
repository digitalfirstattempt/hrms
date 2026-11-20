import {
  INCENTIVE_RULE_KINDS,
  INCENTIVE_SLABS_MAX,
  MAX_INCENTIVE_RATE_PAISE,
  MAX_INCENTIVE_BASIS_POINTS,
  MAX_SLAB_JOININGS,
  type IncentiveRuleKind,
} from '@fa/shared';
import type { SlabTier } from './incentive-amount.js';

/** The values that decide what a rule pays, as stored (and as the audit row keeps them). */
export type RuleValues = {
  kind: IncentiveRuleKind;
  amountPaise: number | null;
  basisPoints: number | null;
  slabs: SlabTier[];
  /** A percent rule paid on the fee the client actually paid (T-2155, D-22155b); false or absent = the fee billed. */
  onReceipts?: boolean;
};

/**
 * The sentence for what is wrong with a rule's values, or `null` when they hold together: a flat
 * rule has one amount, a percent rule one share, a slab rule one to ten tiers that start at
 * different joining counts. The DB has the same checks (`incentive_rules_kind_values`).
 */
export function ruleValuesError(values: RuleValues): string | null {
  if (!INCENTIVE_RULE_KINDS.includes(values.kind)) return 'Choose a rule type.';
  const { kind, amountPaise, basisPoints, slabs } = values;
  if (values.onReceipts && kind !== 'PERCENT_OF_FEE') {
    return 'Only a percent rule can be paid on the fee received.';
  }
  if (kind === 'PER_JOINING') {
    if (basisPoints !== null || slabs.length > 0) {
      return 'A flat rule has an amount per joining and nothing else.';
    }
    if (
      amountPaise === null ||
      !Number.isInteger(amountPaise) ||
      amountPaise < 1 ||
      amountPaise > MAX_INCENTIVE_RATE_PAISE
    ) {
      return 'Enter the amount paid per joining.';
    }
    return null;
  }
  if (kind === 'PERCENT_OF_FEE') {
    if (amountPaise !== null || slabs.length > 0) {
      return 'A percent rule has a share of the fee and nothing else.';
    }
    if (
      basisPoints === null ||
      !Number.isInteger(basisPoints) ||
      basisPoints < 1 ||
      basisPoints > MAX_INCENTIVE_BASIS_POINTS
    ) {
      return 'Enter the share of the fee, above 0 and at most 100.';
    }
    return null;
  }
  if (amountPaise !== null || basisPoints !== null) {
    return 'A slab rule has tiers and no single amount or share.';
  }
  if (slabs.length < 1 || slabs.length > INCENTIVE_SLABS_MAX) {
    return `Add 1 to ${INCENTIVE_SLABS_MAX} tiers.`;
  }
  const seen = new Set<number>();
  for (const tier of slabs) {
    if (
      !Number.isInteger(tier.fromJoinings) ||
      tier.fromJoinings < 1 ||
      tier.fromJoinings > MAX_SLAB_JOININGS
    ) {
      return `A tier starts at 1 to ${MAX_SLAB_JOININGS} joinings.`;
    }
    if (
      !Number.isInteger(tier.amountPaise) ||
      tier.amountPaise < 1 ||
      tier.amountPaise > MAX_INCENTIVE_RATE_PAISE
    ) {
      return 'Enter the amount paid per joining in each tier.';
    }
    if (seen.has(tier.fromJoinings)) {
      return 'Two tiers start at the same number of joinings.';
    }
    seen.add(tier.fromJoinings);
  }
  return null;
}

/** Tiers in the order they are kept and shown: fewest joinings first. */
export function sortedTiers(slabs: readonly SlabTier[]): SlabTier[] {
  return slabs
    .map(({ fromJoinings, amountPaise }) => ({ fromJoinings, amountPaise }))
    .sort((a, b) => a.fromJoinings - b.fromJoinings);
}
