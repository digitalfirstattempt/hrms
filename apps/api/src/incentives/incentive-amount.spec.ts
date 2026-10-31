import {
  incentiveDueOn,
  percentOfFeePaise,
  slabAmountPaise,
  slabRatePaise,
} from './incentive-amount.js';

describe('percentOfFeePaise', () => {
  it('works out a share of the fee in paise (8.33% of Rs 50,000)', () => {
    // 5,000,000 x 833 / 10,000 = 416,500 paise = Rs 4,165.
    expect(percentOfFeePaise(5_000_000, 833)).toBe(416_500);
  });

  it('rounds half up to the paisa', () => {
    expect(percentOfFeePaise(1, 5000)).toBe(1); // 0.5 up
    expect(percentOfFeePaise(3, 1666)).toBe(0); // 0.4998 down
    expect(percentOfFeePaise(3, 1667)).toBe(1); // 0.5001 up
  });

  it('pays the whole fee at 100% and stays exact at the largest fee', () => {
    expect(percentOfFeePaise(2_147_483_647, 10_000)).toBe(2_147_483_647);
  });
});

describe('slabRatePaise', () => {
  const tiers = [
    { fromJoinings: 3, amountPaise: 100_000 },
    { fromJoinings: 5, amountPaise: 150_000 },
    { fromJoinings: 10, amountPaise: 250_000 },
  ];

  it('pays nothing below the first tier', () => {
    expect(slabRatePaise(tiers, 0)).toBeNull();
    expect(slabRatePaise(tiers, 2)).toBeNull();
  });

  it('uses the highest tier reached, for every joining of the month', () => {
    expect(slabRatePaise(tiers, 3)).toBe(100_000);
    expect(slabRatePaise(tiers, 4)).toBe(100_000);
    expect(slabRatePaise(tiers, 5)).toBe(150_000);
    expect(slabRatePaise(tiers, 9)).toBe(150_000);
    expect(slabRatePaise(tiers, 10)).toBe(250_000);
    expect(slabRatePaise(tiers, 400)).toBe(250_000);
  });

  it('does not depend on the order the tiers are given in', () => {
    expect(slabRatePaise([...tiers].reverse(), 6)).toBe(150_000);
  });
});

describe('slabAmountPaise', () => {
  it('multiplies the rate by the joinings', () => {
    expect(slabAmountPaise(150_000, 5)).toBe(750_000);
  });

  it('refuses a total that does not fit an Int', () => {
    expect(slabAmountPaise(10_000_000, 215)).toBeNull();
    expect(slabAmountPaise(10_000_000, 214)).toBe(2_140_000_000);
  });
});

describe('incentiveDueOn', () => {
  it('is the joining date plus the billing days', () => {
    expect(incentiveDueOn('2026-11-03', 30)).toBe('2026-12-03');
    expect(incentiveDueOn('2026-12-20', 15)).toBe('2027-01-04');
  });

  it('is the joining date when the client has no billing days', () => {
    expect(incentiveDueOn('2026-11-03', null)).toBe('2026-11-03');
    expect(incentiveDueOn('2026-11-03', 0)).toBe('2026-11-03');
  });
});
