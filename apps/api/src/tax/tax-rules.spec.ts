import { describe, expect, it } from 'vitest';
import {
  cleanRules,
  parseRules,
  taxRulesError,
  type TaxRules,
} from './tax-rules.js';

const RULES: TaxRules = {
  standardDeductionPaise: 5_000_000,
  rebateLimitPaise: 50_000_000,
  rebateMaxPaise: 1_250_000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30_000_000, rateBasisPoints: 500 },
  ],
};

describe('taxRulesError', () => {
  it('accepts a first slab at 0, rising slabs and a rebate with both amounts', () => {
    expect(taxRulesError(RULES)).toBeNull();
  });

  it('accepts no rebate at all', () => {
    expect(
      taxRulesError({ ...RULES, rebateLimitPaise: 0, rebateMaxPaise: 0 }),
    ).toBeNull();
  });

  it('refuses a first slab that does not start at 0', () => {
    expect(
      taxRulesError({
        ...RULES,
        slabs: [{ fromPaise: 100, rateBasisPoints: 0 }],
      }),
    ).toBe('The first slab must start at ₹0.');
  });

  it('refuses two slabs that start at the same place', () => {
    expect(
      taxRulesError({
        ...RULES,
        slabs: [
          { fromPaise: 0, rateBasisPoints: 0 },
          { fromPaise: 5, rateBasisPoints: 500 },
          { fromPaise: 5, rateBasisPoints: 1000 },
        ],
      }),
    ).toBe('Each slab must start above the one before it.');
  });

  it('refuses a rebate with only one of its two amounts', () => {
    const message =
      'Enter both the rebate’s income limit and its largest amount, or leave both at 0 for no rebate.';
    expect(taxRulesError({ ...RULES, rebateMaxPaise: 0 })).toBe(message);
    expect(taxRulesError({ ...RULES, rebateLimitPaise: 0 })).toBe(message);
  });

  it('refuses no slabs', () => {
    expect(taxRulesError({ ...RULES, slabs: [] })).toBe(
      'The first slab must start at ₹0.',
    );
  });
});

describe('cleanRules', () => {
  it('puts the slabs in ascending order and keeps only the known fields', () => {
    const clean = cleanRules({
      ...RULES,
      slabs: [
        { fromPaise: 30_000_000, rateBasisPoints: 500, extra: 1 } as never,
        { fromPaise: 0, rateBasisPoints: 0 },
      ],
    });
    expect(clean.slabs).toEqual(RULES.slabs);
  });
});

describe('parseRules', () => {
  it('reads an audit row back, with defaults for what an old row lacks', () => {
    expect(parseRules(RULES)).toEqual(RULES);
    expect(parseRules({})).toEqual({
      standardDeductionPaise: 0,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 0,
      slabs: [],
    });
  });
});
