import { describe, expect, it } from 'vitest';
import { monthsBetween } from './application-sources-report.js';

describe('monthsBetween (T-1801)', () => {
  it('lists every India month from the first to the last, across a year end', () => {
    expect(
      monthsBetween(
        new Date('2026-11-30T19:00:00Z'), // 1 Dec 00:30 India
        new Date('2027-02-01T00:00:00Z'),
      ),
    ).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('gives one month when both fall in it', () => {
    expect(
      monthsBetween(
        new Date('2026-11-01T00:00:00Z'),
        new Date('2026-11-20T00:00:00Z'),
      ),
    ).toEqual(['2026-11']);
  });
});
