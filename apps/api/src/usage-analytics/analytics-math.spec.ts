import { describe, expect, it } from 'vitest';
import { lastMonths, monthKey } from './analytics-math.js';

describe('analytics math', () => {
  it('names a UTC month', () => {
    expect(monthKey(new Date('2026-11-30T23:00:00Z'))).toBe('2026-11');
  });

  it('lists the months oldest first and crosses a year end', () => {
    expect(lastMonths(new Date('2026-02-10T00:00:00Z'), 4)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
  });
});
