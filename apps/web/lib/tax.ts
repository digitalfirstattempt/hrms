import { BASIS_POINTS_MAX, TAX_REGIME_LABEL, type TaxRegime } from "@fa/shared";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatPaise } from "@/lib/money";

/** What the API holds for one regime's rules (an audit row's before or after too). */
export type TaxRules = {
  standardDeductionPaise: number;
  rebateLimitPaise: number;
  rebateMaxPaise: number;
  cessBasisPoints: number;
  slabs: { fromPaise: number; rateBasisPoints: number }[];
};

/**
 * Typed percent to basis points, 0 included: "5" → 500, "0" → 0, "12.5" → 1250. `null` for anything that is not 0 to 100
 * with up to two decimals. (`percentTextToBasisPoints` in `lib/deductions.ts` refuses 0: a deduction rate must be above it, a slab's need not.)
 */
export function rateTextToBasisPoints(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const [, whole = "0", fraction = ""] = match;
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return basisPoints <= BASIS_POINTS_MAX ? basisPoints : null;
}

/** A slab as a line: "₹3,00,000 to ₹6,00,000: 5%", the last one "Above ₹9,00,000: 20%". */
export function describeSlab(slab: TaxRules["slabs"][number], next?: TaxRules["slabs"][number]): string {
  const rate = `${basisPointsToPercentText(slab.rateBasisPoints)}%`;
  if (!next) return slab.fromPaise === 0 ? `Any income: ${rate}` : `Above ${formatPaise(slab.fromPaise)}: ${rate}`;
  return `${formatPaise(slab.fromPaise)} to ${formatPaise(next.fromPaise)}: ${rate}`;
}

/** The slabs as lines, in order. */
export function describeSlabs(slabs: TaxRules["slabs"]): string[] {
  return slabs.map((slab, index) => describeSlab(slab, slabs[index + 1]));
}

/** The rebate in words: "None" or "Up to ₹5,00,000 taxable income, at most ₹12,500". */
export function describeRebate({ rebateLimitPaise, rebateMaxPaise }: Pick<TaxRules, "rebateLimitPaise" | "rebateMaxPaise">): string {
  return rebateLimitPaise === 0 ? "None" : `Taxable income up to ${formatPaise(rebateLimitPaise)}, at most ${formatPaise(rebateMaxPaise)}`;
}

/**
 * What one edit of a regime's rules changed, as short phrases for the change log: each part that moved as "from → to".
 * The first entry of a regime (`from` null) lists every part.
 */
export function describeRuleChanges(from: TaxRules | null, to: TaxRules): string[] {
  const parts: string[] = [];
  const moved = (label: string, before: string | null, after: string) => {
    if (before !== after) parts.push(before === null ? `${label}: ${after}` : `${label}: ${before} → ${after}`);
  };
  moved("Standard deduction", from && formatPaise(from.standardDeductionPaise), formatPaise(to.standardDeductionPaise));
  moved("Rebate", from && describeRebate(from), describeRebate(to));
  moved("Cess", from && `${basisPointsToPercentText(from.cessBasisPoints)}%`, `${basisPointsToPercentText(to.cessBasisPoints)}%`);
  moved("Slabs", from && describeSlabs(from.slabs).join("; "), describeSlabs(to.slabs).join("; "));
  return parts;
}

/** "New regime" or "Old regime". */
export function regimeLabel(regime: TaxRegime): string {
  return TAX_REGIME_LABEL[regime];
}
