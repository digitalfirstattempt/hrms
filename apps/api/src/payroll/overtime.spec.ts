import { describe, expect, it } from 'vitest';
import { overtimeMinutesIn, overtimePaise } from './overtime.js';

describe('overtimeMinutesIn', () => {
  it('counts only the minutes past the standard day, and nothing for an open day', () => {
    expect(overtimeMinutesIn([480, 540, 600, 300, null], 480)).toBe(60 + 120);
  });
  it('is zero with no days', () => {
    expect(overtimeMinutesIn([], 480)).toBe(0);
  });
});

describe('overtimePaise', () => {
  // Salary 26,000.00, 26 working days, 8 hour day: 1,000.00 a day, 125.00 an hour.
  const salary = 2_600_000;
  it('pays one hour at 1.5 times: 187.50', () => {
    expect(overtimePaise(salary, 60, 26, 480, 15_000)).toBe(18_750);
  });
  it('pays at 1 times and 2 times', () => {
    expect(overtimePaise(salary, 120, 26, 480, 10_000)).toBe(25_000);
    expect(overtimePaise(salary, 120, 26, 480, 20_000)).toBe(50_000);
  });
  it('pays nothing without a multiplier, minutes or working days', () => {
    expect(overtimePaise(salary, 60, 26, 480, null)).toBe(0);
    expect(overtimePaise(salary, 0, 26, 480, 15_000)).toBe(0);
    expect(overtimePaise(salary, 60, 0, 480, 15_000)).toBe(0);
  });
  it('rounds half up to the paisa', () => {
    // 1 minute at 1 times: 2,600,000 / (26 x 480) = 208.33 paise.
    expect(overtimePaise(salary, 1, 26, 480, 10_000)).toBe(208);
    // 3 minutes: 625 paise exactly.
    expect(overtimePaise(salary, 3, 26, 480, 10_000)).toBe(625);
  });
  it('does not lose precision on a large salary and many minutes', () => {
    const exact =
      (900_000_000n * 12_000n * 30_000n * 2n + 20n * 480n * 10_000n) /
      (20n * 480n * 10_000n * 2n);
    expect(overtimePaise(900_000_000, 12_000, 20, 480, 30_000)).toBe(
      Number(exact),
    );
  });
});
