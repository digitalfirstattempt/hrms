import { describe, expect, it } from 'vitest';
import type { PayoutTermValues } from '@fa/shared';
import { jdTermAmountPaise, replacementDaysFor } from './jd-payout-term.js';

describe('replacementDaysFor (T-2308, D-22308; T-2345, D-22345)', () => {
  it('the job days win, else the client days, else the vendor or agreement days, else none', () => {
    expect(replacementDaysFor(90, 30, 45)).toBe(90);
    expect(replacementDaysFor(0, 30, 45)).toBe(0);
    expect(replacementDaysFor(null, 30, 45)).toBe(30);
    expect(replacementDaysFor(undefined, 30, 45)).toBe(30);
    expect(replacementDaysFor(null, null, 45)).toBe(45);
    expect(replacementDaysFor(null, undefined, 45)).toBe(45);
    expect(replacementDaysFor(null, 0, 45)).toBe(0);
    expect(replacementDaysFor(null, null, null)).toBeNull();
  });
});

const none = { amountPaise: null, basisPoints: null, slabs: null };

describe('jdTermAmountPaise (T-2155, D-22155)', () => {
  it('a flat term pays its amount for the one joining', () => {
    const term: PayoutTermValues = {
      ...none,
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1_500_000,
    };
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 7, revenuePaise: 0 }),
    ).toBe(1_500_000);
  });

  it('a closure slab pays the per-joining rate of the tier the month reaches', () => {
    const term: PayoutTermValues = {
      ...none,
      kind: 'CLOSURE_SLAB',
      slabs: [
        { fromJoinings: 1, amountPaise: 100_000 },
        { fromJoinings: 3, amountPaise: 250_000 },
      ],
    };
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 1, revenuePaise: 0 }),
    ).toBe(100_000);
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 2, revenuePaise: 0 }),
    ).toBe(100_000);
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 3, revenuePaise: 0 }),
    ).toBe(250_000);
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 9, revenuePaise: 0 }),
    ).toBe(250_000);
  });

  it('below the first slab tier pays nothing', () => {
    const term: PayoutTermValues = {
      ...none,
      kind: 'CLOSURE_SLAB',
      slabs: [{ fromJoinings: 2, amountPaise: 100_000 }],
    };
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 1, revenuePaise: 0 }),
    ).toBe(0);
  });

  it('a percent of revenue is its share of the invoice line, rounded down', () => {
    const term: PayoutTermValues = {
      ...none,
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 2_500,
    };
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 1, revenuePaise: 8_000_003 }),
    ).toBe(2_000_000);
    expect(
      jdTermAmountPaise(term, { joiningsInMonth: 1, revenuePaise: 0 }),
    ).toBe(0);
  });
});
