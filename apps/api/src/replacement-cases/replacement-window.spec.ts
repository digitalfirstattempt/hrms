import { describe, expect, it } from 'vitest';
import {
  clauseRefusal,
  deadlineDays,
  replacementDaysLeft,
  replacementWindowEnd,
} from './replacement-window.js';

describe('replacementWindowEnd', () => {
  it('starts the same length again from the replacement joining date', () => {
    expect(replacementWindowEnd('2026-01-01', '2026-04-01', '2026-02-10')).toBe(
      '2026-05-11',
    );
  });

  it('is null when the original had no replacement period', () => {
    expect(replacementWindowEnd('2026-01-01', null, '2026-02-10')).toBeNull();
  });
});

describe('replacementDaysLeft', () => {
  it('counts to the deadline and goes negative after it', () => {
    expect(replacementDaysLeft('2026-11-20', '2026-11-17')).toBe(3);
    expect(replacementDaysLeft('2026-11-20', '2026-11-20')).toBe(0);
    expect(replacementDaysLeft('2026-11-20', '2026-11-22')).toBe(-2);
  });
});

describe('clauseRefusal (T-2062)', () => {
  it('owes a replacement for a drop from the joining date to the last day of the period, both included', () => {
    expect(clauseRefusal('2026-01-01', '2026-01-01', 90)).toBeNull();
    expect(clauseRefusal('2026-01-01', '2026-04-01', 90)).toBeNull();
  });

  it('refuses a drop after the period, before joining, with no known day or no clause', () => {
    expect(clauseRefusal('2026-01-01', '2026-04-02', 90)).toBe(
      'No replacement is owed: the candidate dropped on 2 Apr 2026, after the 90-day replacement period ended on 1 Apr 2026.',
    );
    expect(clauseRefusal('2026-01-10', '2026-01-09', 90)).toMatch(
      /before the joining date 10 Jan 2026/,
    );
    expect(clauseRefusal('2026-01-01', null, 90)).toMatch(
      /drop date is not known/,
    );
    expect(clauseRefusal('2026-01-01', '2026-01-05', null)).toMatch(
      /no approved replacement days/,
    );
  });
});

describe('deadlineDays (T-1746)', () => {
  it("uses the JD's days when set, else the client's", () => {
    expect(
      deadlineDays({
        replacementDays: 20,
        client: { replacementDeadlineDays: 10 },
      }),
    ).toBe(20);
    expect(
      deadlineDays({
        replacementDays: 0,
        client: { replacementDeadlineDays: 10 },
      }),
    ).toBe(0);
    expect(
      deadlineDays({
        replacementDays: null,
        client: { replacementDeadlineDays: 10 },
      }),
    ).toBe(10);
    expect(
      deadlineDays({
        replacementDays: null,
        client: { replacementDeadlineDays: null },
      }),
    ).toBeNull();
  });
});
