import { baseAllowance, carriedDays, type AllowanceRule } from './allowance.js';

const rule = (over: Partial<AllowanceRule> = {}): AllowanceRule => ({
  yearlyAllowanceDays: 12,
  carryForwardDays: 0,
  prorateFirstYear: false,
  ...over,
});

describe('baseAllowance', () => {
  it('is null for a type with no cap', () => {
    expect(
      baseAllowance(rule({ yearlyAllowanceDays: null }), 2026, '2026-03-01'),
    ).toBeNull();
  });

  it('gives the whole allowance when the type does not pro-rate', () => {
    expect(baseAllowance(rule(), 2026, '2026-10-15')).toBe(12);
  });

  it('pro-rates by the months left, the joining month in full', () => {
    const r = rule({ prorateFirstYear: true });
    expect(baseAllowance(r, 2026, '2026-01-31')).toBe(12);
    expect(baseAllowance(r, 2026, '2026-07-01')).toBe(6);
    expect(baseAllowance(r, 2026, '2026-12-31')).toBe(1);
  });

  it('rounds a pro-rated allowance down to a half day', () => {
    const r = rule({ yearlyAllowanceDays: 10, prorateFirstYear: true });
    // 10 x 11 / 12 = 9.1667 -> 9
    expect(baseAllowance(r, 2026, '2026-02-10')).toBe(9);
    // 10 x 10 / 12 = 8.33 -> 8
    expect(baseAllowance(r, 2026, '2026-03-10')).toBe(8);
    // 7 x 5 / 12 = 2.9167 -> 2.5
    expect(
      baseAllowance(
        rule({ yearlyAllowanceDays: 7, prorateFirstYear: true }),
        2026,
        '2026-08-01',
      ),
    ).toBe(2.5);
  });

  it('gives the whole allowance in any year but the joining year', () => {
    const r = rule({ prorateFirstYear: true });
    expect(baseAllowance(r, 2027, '2026-07-01')).toBe(12);
    expect(baseAllowance(r, 2026, null)).toBe(12);
  });
});

describe('baseAllowance edge cases', () => {
  it('gives the whole allowance for a year before the joining year', () => {
    const r = rule({ prorateFirstYear: true });
    expect(baseAllowance(r, 2025, '2026-07-01')).toBe(12);
  });

  it('can be 0 when the months left are too few for half a day', () => {
    const r = rule({ yearlyAllowanceDays: 1, prorateFirstYear: true });
    // 1 x 5 / 12 = 0.42 -> rounded down to a half day: 0
    expect(baseAllowance(r, 2026, '2026-08-01')).toBe(0);
    // 1 x 6 / 12 = 0.5 stays half a day
    expect(baseAllowance(r, 2026, '2026-07-01')).toBe(0.5);
  });
});

describe('carriedDays', () => {
  const carry = rule({ carryForwardDays: 5 });

  it('is 0 for a type without carry-forward', () => {
    expect(carriedDays(rule(), 2027, '2020-01-01', 0)).toBe(0);
  });

  it('carries the unused days up to the limit', () => {
    expect(carriedDays(carry, 2027, '2020-01-01', 2)).toBe(5);
    expect(carriedDays(carry, 2027, '2020-01-01', 10)).toBe(2);
    expect(carriedDays(carry, 2027, '2020-01-01', 12)).toBe(0);
    expect(carriedDays(carry, 2027, '2020-01-01', 9.5)).toBe(2.5);
  });

  it('treats a missing joining date as a full previous year', () => {
    expect(carriedDays(carry, 2027, null, 11)).toBe(1);
  });

  it('carries nothing for a person who joined in the year or later', () => {
    expect(carriedDays(carry, 2027, '2027-01-01', 0)).toBe(0);
    expect(carriedDays(carry, 2027, '2028-01-01', 0)).toBe(0);
  });

  it('measures the first year against its pro-rated allowance', () => {
    const r = rule({ carryForwardDays: 5, prorateFirstYear: true });
    // joined July 2026: 6 days in 2026, 4 used -> 2 unused
    expect(carriedDays(r, 2027, '2026-07-01', 4)).toBe(2);
  });

  it('is 0 without an allowance', () => {
    expect(
      carriedDays(
        rule({ yearlyAllowanceDays: null, carryForwardDays: 0 }),
        2027,
        null,
        0,
      ),
    ).toBe(0);
  });

  it('carries nothing when the type has carry-forward but no allowance to measure against', () => {
    expect(
      carriedDays(
        rule({ yearlyAllowanceDays: null, carryForwardDays: 5 }),
        2027,
        '2020-01-01',
        0,
      ),
    ).toBe(0);
  });

  it('measures a joiner of last 31 December against one month of last year', () => {
    const r = rule({ carryForwardDays: 5, prorateFirstYear: true });
    expect(baseAllowance(r, 2026, '2026-12-31')).toBe(1);
    expect(carriedDays(r, 2027, '2026-12-31', 0)).toBe(1);
    expect(carriedDays(r, 2027, '2026-12-31', 1)).toBe(0);
  });

  it('never carries a negative number when more was used than allowed', () => {
    expect(carriedDays(rule({ carryForwardDays: 5 }), 2027, null, 40)).toBe(0);
  });
});

{
  describe('Leave policy: allowance', () => {
    it('works out the allowance and what carries over', () => {
      const rule = {
        yearlyAllowanceDays: 12,
        carryForwardDays: 5,
        prorateFirstYear: true,
      };
      expect(
        baseAllowance({ ...rule, yearlyAllowanceDays: null }, 2026, null),
      ).toBeNull();
      expect(baseAllowance(rule, 2026, null)).toBe(12);
      expect(baseAllowance(rule, 2026, '2025-05-01')).toBe(12);
      expect(
        baseAllowance({ ...rule, prorateFirstYear: false }, 2026, '2026-05-01'),
      ).toBe(12);
      expect(baseAllowance(rule, 2026, '2026-07-15')).toBe(6);
      expect(carriedDays({ ...rule, carryForwardDays: 0 }, 2026, null, 0)).toBe(
        0,
      );
      expect(carriedDays(rule, 2026, '2026-02-01', 0)).toBe(0);
      expect(carriedDays(rule, 2026, '2027-02-01', 0)).toBe(0);
      expect(
        carriedDays({ ...rule, yearlyAllowanceDays: null }, 2026, null, 0),
      ).toBe(0);
      expect(carriedDays(rule, 2026, '2020-01-01', 9)).toBe(3);
      expect(carriedDays(rule, 2026, '2020-01-01', 2)).toBe(5);
      expect(carriedDays(rule, 2026, null, 20)).toBe(0);
    });
  });
}
