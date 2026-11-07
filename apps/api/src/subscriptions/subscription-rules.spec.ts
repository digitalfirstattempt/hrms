import { describe, expect, it } from 'vitest';
import {
  addDays,
  addInterval,
  classifyChange,
  priceOf,
} from './subscription-rules.js';

const starter = { sortOrder: 1, monthlyPaise: 499900, yearlyPaise: 4999000 };
const scale = { sortOrder: 3, monthlyPaise: 3999900, yearlyPaise: 39999000 };

describe('addInterval', () => {
  it('adds a month and keeps the day', () => {
    expect(
      addInterval(new Date('2026-11-07T10:00:00Z'), 'MONTHLY').toISOString(),
    ).toBe('2026-12-07T10:00:00.000Z');
  });

  it('clamps to the end of a shorter month', () => {
    expect(
      addInterval(new Date('2026-01-31T00:00:00Z'), 'MONTHLY').toISOString(),
    ).toBe('2026-02-28T00:00:00.000Z');
    expect(
      addInterval(new Date('2028-01-31T00:00:00Z'), 'MONTHLY').toISOString(),
    ).toBe('2028-02-29T00:00:00.000Z');
  });

  it('adds a year, and a leap day lands on 28 Feb', () => {
    expect(
      addInterval(new Date('2028-02-29T00:00:00Z'), 'YEARLY').toISOString(),
    ).toBe('2029-02-28T00:00:00.000Z');
    expect(
      addInterval(new Date('2026-12-15T00:00:00Z'), 'YEARLY').toISOString(),
    ).toBe('2027-12-15T00:00:00.000Z');
  });

  it('rolls the year over for a monthly step in December', () => {
    expect(
      addInterval(new Date('2026-12-31T00:00:00Z'), 'MONTHLY').toISOString(),
    ).toBe('2027-01-31T00:00:00.000Z');
  });
});

describe('addDays', () => {
  it('adds whole days', () => {
    expect(addDays(new Date('2026-11-07T00:00:00Z'), 14).toISOString()).toBe(
      '2026-11-21T00:00:00.000Z',
    );
  });
});

describe('priceOf', () => {
  it('picks the interval price', () => {
    expect(priceOf(starter, 'MONTHLY')).toBe(499900);
    expect(priceOf(starter, 'YEARLY')).toBe(4999000);
  });
});

describe('classifyChange', () => {
  it('a higher plan is an upgrade, whatever the interval', () => {
    expect(
      classifyChange(
        { plan: starter, interval: 'YEARLY' },
        { plan: scale, interval: 'MONTHLY' },
      ),
    ).toBe('UPGRADE');
  });

  it('a lower plan waits for the renewal', () => {
    expect(
      classifyChange(
        { plan: scale, interval: 'MONTHLY' },
        { plan: starter, interval: 'MONTHLY' },
      ),
    ).toBe('AT_RENEWAL');
  });

  it('the same plan on another interval waits for the renewal', () => {
    expect(
      classifyChange(
        { plan: starter, interval: 'MONTHLY' },
        { plan: starter, interval: 'YEARLY' },
      ),
    ).toBe('AT_RENEWAL');
  });

  it('the same plan and interval is no change', () => {
    expect(
      classifyChange(
        { plan: starter, interval: 'MONTHLY' },
        { plan: starter, interval: 'MONTHLY' },
      ),
    ).toBe('SAME');
  });
});
