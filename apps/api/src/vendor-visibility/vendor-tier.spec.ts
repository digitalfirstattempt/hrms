import { cutoffFor, tierOf, type VisibilityRule } from './vendor-tier.js';

const rule: VisibilityRule = {
  enabled: true,
  headStartHours: 24,
  minSuccessPercent: 20,
  minSupplied: 5,
};

describe('tierOf', () => {
  it('is priority at the threshold, with the success rate of the performance page (placed / supplied)', () => {
    expect(tierOf(rule, { supplied: 10, placed: 2 })).toBe('PRIORITY');
    expect(tierOf(rule, { supplied: 10, placed: 1 })).toBe('STANDARD');
  });

  it('needs the minimum number of supplied candidates, so one placement does not decide', () => {
    expect(tierOf(rule, { supplied: 4, placed: 4 })).toBe('STANDARD');
    expect(tierOf(rule, { supplied: 5, placed: 5 })).toBe('PRIORITY');
  });

  it('puts a vendor with no candidates in the standard tier', () => {
    expect(tierOf(rule, undefined)).toBe('STANDARD');
    expect(
      tierOf(
        { ...rule, minSupplied: 1, minSuccessPercent: 0 },
        { supplied: 0, placed: 0 },
      ),
    ).toBe('STANDARD');
  });

  it('rounds the rate to one decimal like the page, 19.96 reads 20.0', () => {
    expect(
      tierOf({ ...rule, minSupplied: 1 }, { supplied: 1000, placed: 200 }),
    ).toBe('PRIORITY');
    expect(
      tierOf({ ...rule, minSupplied: 1 }, { supplied: 3000, placed: 599 }),
    ).toBe('PRIORITY');
  });
});

describe('cutoffFor', () => {
  const now = new Date('2026-11-06T12:00:00Z');

  it('gives a standard vendor a cutoff of now minus the head start', () => {
    expect(cutoffFor(rule, 'STANDARD', now)).toEqual(
      new Date('2026-11-05T12:00:00Z'),
    );
  });

  it('gives no cutoff to a priority vendor or while the rule is off', () => {
    expect(cutoffFor(rule, 'PRIORITY', now)).toBeNull();
    expect(cutoffFor({ ...rule, enabled: false }, 'STANDARD', now)).toBeNull();
  });
});
