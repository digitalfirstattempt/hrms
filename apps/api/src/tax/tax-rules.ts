import type { Prisma } from '../generated/prisma/client.js';

/** The rules of one regime as an audit row keeps them (a plain type, so Prisma takes it as JSON). */
export type TaxRules = {
  standardDeductionPaise: number;
  rebateLimitPaise: number;
  rebateMaxPaise: number;
  cessBasisPoints: number;
  slabs: { fromPaise: number; rateBasisPoints: number }[];
};

/**
 * The sentence for rules that can't work, or null (T-751, D-134): the first slab starts at 0, slabs rise one by
 * one with no repeated start, and the rebate has both its income limit and its largest amount, or neither.
 */
export function taxRulesError(rules: TaxRules): string | null {
  const [first] = rules.slabs;
  if (!first || first.fromPaise !== 0) {
    return 'The first slab must start at ₹0.';
  }
  for (let i = 1; i < rules.slabs.length; i += 1) {
    const before = rules.slabs[i - 1];
    const slab = rules.slabs[i];
    if (before && slab && slab.fromPaise <= before.fromPaise) {
      return 'Each slab must start above the one before it.';
    }
  }
  if ((rules.rebateLimitPaise === 0) !== (rules.rebateMaxPaise === 0)) {
    return 'Enter both the rebate’s income limit and its largest amount, or leave both at 0 for no rebate.';
  }
  return null;
}

/** The clean rules from a request body: slabs in ascending order, only the known fields. */
export function cleanRules(rules: TaxRules): TaxRules {
  return {
    standardDeductionPaise: rules.standardDeductionPaise,
    rebateLimitPaise: rules.rebateLimitPaise,
    rebateMaxPaise: rules.rebateMaxPaise,
    cessBasisPoints: rules.cessBasisPoints,
    slabs: rules.slabs
      .map(({ fromPaise, rateBasisPoints }) => ({ fromPaise, rateBasisPoints }))
      .sort((a, b) => a.fromPaise - b.fromPaise),
  };
}

/** An audit row's JSON back into rules. */
export function parseRules(json: Prisma.JsonValue): TaxRules {
  const raw = json as Partial<TaxRules>;
  return {
    standardDeductionPaise: raw.standardDeductionPaise ?? 0,
    rebateLimitPaise: raw.rebateLimitPaise ?? 0,
    rebateMaxPaise: raw.rebateMaxPaise ?? 0,
    cessBasisPoints: raw.cessBasisPoints ?? 0,
    slabs: raw.slabs ?? [],
  };
}
