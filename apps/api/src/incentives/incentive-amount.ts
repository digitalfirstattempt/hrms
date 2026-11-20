import { MAX_INCENTIVE_BASIS_POINTS, MAX_INCENTIVE_PAISE } from '@fa/shared';
import { addDays } from '../common/date-only.js';

/** One tier of a slab rule: from this many joinings in a month, each joining pays `amountPaise`. */
export type SlabTier = { fromJoinings: number; amountPaise: number };

/**
 * What an incentive pays for one joining under a percent rule (T-783, D-119): the fee billed to the
 * client times the basis points over 10,000, rounded half up to the paisa. The one place a share of
 * a fee becomes money; never compute it another way, never in the web app.
 */
export function percentOfFeePaise(
  feePaise: number,
  basisPoints: number,
): number {
  return Math.floor(
    (feePaise * basisPoints + MAX_INCENTIVE_BASIS_POINTS / 2) /
      MAX_INCENTIVE_BASIS_POINTS,
  );
}

/**
 * The part of one invoice line's fee the client has actually paid (T-2155, D-22155b): the line's fee times the cash and
 * TDS received over the invoice total (GST included on both sides, so the share is the same before GST), rounded down.
 * Credit notes and write-offs (`offsetPaise`) settle an invoice but are not money, so they are left out. BigInt: a fee
 * and an invoice total are each up to about 2.1 billion paise.
 */
export function receivedFeePaise(
  linePaise: number,
  invoice: { totalPaise: number; settledPaise: number; offsetPaise: number },
): number {
  const cash = Math.min(
    invoice.totalPaise,
    invoice.settledPaise - invoice.offsetPaise,
  );
  if (linePaise <= 0 || invoice.totalPaise <= 0 || cash <= 0) return 0;
  return Number(
    (BigInt(linePaise) * BigInt(cash)) / BigInt(invoice.totalPaise),
  );
}

/**
 * The per-joining rate a month's joinings earn under a slab (D-119): the tier with the highest
 * `fromJoinings` not above `count`. Reaching a tier raises the rate for all of the month's
 * joinings, not only those above the threshold. `null` below the first tier.
 */
export function slabRatePaise(
  tiers: readonly SlabTier[],
  count: number,
): number | null {
  let rate: number | null = null;
  let from = 0;
  for (const tier of tiers) {
    if (tier.fromJoinings <= count && tier.fromJoinings > from) {
      rate = tier.amountPaise;
      from = tier.fromJoinings;
    }
  }
  return rate;
}

/** What a slab pays: the tier's rate for every joining of the month; `null` when it would not fit an `Int`. */
export function slabAmountPaise(
  ratePaise: number,
  count: number,
): number | null {
  const total = ratePaise * count;
  return total <= MAX_INCENTIVE_PAISE ? total : null;
}

/** The day an incentive falls due: the joining date plus the client's billing days (none = the joining date). */
export function incentiveDueOn(
  joiningDay: string,
  billingDays: number | null,
): string {
  return addDays(joiningDay, billingDays ?? 0);
}
