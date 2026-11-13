import {
  shareOfMonth,
  weekShareOf,
  WHOLE_MONTH,
  mondaysOfMonth,
} from './month-share.js';

describe('weekShareOf', () => {
  it.each([
    // [Monday, its place, the Mondays of its month]
    ['2026-10-05', 0, 4],
    ['2026-10-26', 3, 4],
    ['2026-11-02', 0, 5],
    ['2026-11-30', 4, 5],
    // A week that ends in October belongs to September, where its Monday is.
    ['2026-09-28', 3, 4],
    ['2024-02-26', 3, 4],
    ['2027-03-01', 0, 5],
  ])('the week of %s is week %i of %i', (monday, index, weeks) => {
    expect(weekShareOf(monday)).toEqual({ index, weeks });
  });

  it('refuses a day that is not a Monday', () => {
    expect(() => weekShareOf('2026-10-06')).toThrow();
  });
});

describe('shareOfMonth', () => {
  const weeksOf = (amount: number, weeks: number) =>
    Array.from({ length: weeks }, (_, index) =>
      shareOfMonth(amount, { index, weeks }),
    );

  it('is the whole amount for a monthly payslip', () => {
    expect(shareOfMonth(20_003, WHOLE_MONTH)).toBe(20_003);
  });

  it('splits evenly when the amount divides', () => {
    expect(weeksOf(20_000, 4)).toEqual([5_000, 5_000, 5_000, 5_000]);
  });

  it('puts the paise left over on the last week', () => {
    expect(weeksOf(20_003, 5)).toEqual([4_000, 4_000, 4_000, 4_000, 4_003]);
    expect(weeksOf(3, 4)).toEqual([0, 0, 0, 3]);
    expect(weeksOf(0, 5)).toEqual([0, 0, 0, 0, 0]);
  });

  it.each([1, 7, 99_999, 432_001, 2_147_483_647])(
    'the weeks of %i always add up to it, in whole paise',
    (amount) => {
      for (const weeks of [4, 5]) {
        const shares = weeksOf(amount, weeks);
        expect(shares.every(Number.isInteger)).toBe(true);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(amount);
      }
    },
  );

  it('gives a percent of the monthly-equivalent pay the same percent of the weekly salary', () => {
    // 12% of 4 x 9,000.00 = 4,320.00; a quarter is 1,080.00, 12% of 9,000.00.
    expect(weeksOf(432_000, 4)).toEqual([108_000, 108_000, 108_000, 108_000]);
  });
});

{
  describe('Payroll: month share', () => {
    it('shares a month across its Mondays so the weeks add up, and refuses a day that is not a Monday', () => {
      const mondays = mondaysOfMonth('2026-03-15');
      expect(mondays).toHaveLength(5);
      expect(weekShareOf('2026-03-09')).toEqual({ index: 1, weeks: 5 });
      expect(() => weekShareOf('2026-03-10')).toThrow('is not a Monday');
      const parts = Array.from({ length: 5 }, (_, index) =>
        shareOfMonth(1003, { index, weeks: 5 }),
      );
      expect(parts.reduce((a, b) => a + b, 0)).toBe(1003);
      expect(parts[4]).toBe(203);
    });
  });
}
