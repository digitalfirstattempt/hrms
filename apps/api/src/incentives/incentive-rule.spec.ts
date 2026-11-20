import {
  ruleValuesError,
  sortedTiers,
  type RuleValues,
} from './incentive-rule.js';

const flat = (amountPaise: number | null): RuleValues => ({
  kind: 'PER_JOINING',
  amountPaise,
  basisPoints: null,
  slabs: [],
});
const percent = (basisPoints: number | null): RuleValues => ({
  kind: 'PERCENT_OF_FEE',
  amountPaise: null,
  basisPoints,
  slabs: [],
});
const slab = (tiers: [number, number][]): RuleValues => ({
  kind: 'SLAB',
  amountPaise: null,
  basisPoints: null,
  slabs: tiers.map(([fromJoinings, amountPaise]) => ({
    fromJoinings,
    amountPaise,
  })),
});

describe('ruleValuesError', () => {
  it('accepts the values that go with each type', () => {
    expect(ruleValuesError(flat(500_000))).toBeNull();
    expect(ruleValuesError(percent(500))).toBeNull();
    expect(
      ruleValuesError(
        slab([
          [3, 100_000],
          [5, 150_000],
        ]),
      ),
    ).toBeNull();
  });

  it('wants one amount on a flat rule, in range', () => {
    expect(ruleValuesError(flat(null))).toMatch(/amount/);
    expect(ruleValuesError(flat(0))).toMatch(/amount/);
    expect(ruleValuesError(flat(10_000_001))).toMatch(/amount/);
    expect(ruleValuesError({ ...flat(100), basisPoints: 5 })).toMatch(
      /nothing else/,
    );
  });

  it('wants a share above 0 and at most 100% on a percent rule', () => {
    expect(ruleValuesError(percent(null))).toMatch(/share/);
    expect(ruleValuesError(percent(0))).toMatch(/share/);
    expect(ruleValuesError(percent(10_001))).toMatch(/share/);
    expect(ruleValuesError(percent(10_000))).toBeNull();
    expect(ruleValuesError({ ...percent(100), amountPaise: 5 })).toMatch(
      /nothing else/,
    );
  });

  it('wants one to ten distinct tiers on a slab rule', () => {
    expect(ruleValuesError(slab([]))).toMatch(/tiers/);
    expect(
      ruleValuesError(
        slab(
          Array.from({ length: 11 }, (_, i) => [i + 1, 100]) as [
            number,
            number,
          ][],
        ),
      ),
    ).toMatch(/tiers/);
    expect(
      ruleValuesError(
        slab([
          [3, 100],
          [3, 200],
        ]),
      ),
    ).toMatch(/same number/);
    expect(ruleValuesError(slab([[0, 100]]))).toMatch(/starts at/);
    expect(ruleValuesError(slab([[3, 0]]))).toMatch(/amount/);
    expect(ruleValuesError({ ...slab([[3, 100]]), amountPaise: 1 })).toMatch(
      /no single/,
    );
  });
});

describe('sortedTiers', () => {
  it('orders tiers by joinings and copies only their fields', () => {
    const sorted = sortedTiers([
      { fromJoinings: 10, amountPaise: 3 },
      { fromJoinings: 3, amountPaise: 1 },
    ]);
    expect(sorted).toEqual([
      { fromJoinings: 3, amountPaise: 1 },
      { fromJoinings: 10, amountPaise: 3 },
    ]);
  });
});

describe('ruleValuesError: paid on receipts (T-2155, D-22155b)', () => {
  it('takes receipts only on a percent rule', () => {
    expect(
      ruleValuesError({
        kind: 'PERCENT_OF_FEE',
        amountPaise: null,
        basisPoints: 500,
        slabs: [],
        onReceipts: true,
      }),
    ).toBeNull();
    expect(
      ruleValuesError({
        kind: 'PER_JOINING',
        amountPaise: 500,
        basisPoints: null,
        slabs: [],
        onReceipts: true,
      }),
    ).toBe('Only a percent rule can be paid on the fee received.');
  });
});
