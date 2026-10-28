import type { DayRules } from '../leave-policy/working-days.js';
import {
  unpaidHalfDaysInMonth,
  unpaidLeaveAmount,
  workingDaysIn,
} from './unpaid-leave.js';

// Sunday off, plus a holiday on Tue 20 Oct 2026.
const RULES: DayRules = {
  weeklyOffs: [0],
  holidays: new Map([['2026-10-20', 'Holiday']]),
};
const leave = (
  startDate: string,
  endDate: string,
  halfDays: number,
  half: { startHalf?: boolean; endHalf?: boolean } = {},
) => ({
  startDate,
  endDate,
  halfDays,
  startHalf: half.startHalf ?? false,
  endHalf: half.endHalf ?? false,
});

describe('workingDaysIn', () => {
  it('leaves out weekly offs and holidays', () => {
    // 31 days, four Sundays (4, 11, 18, 25) and one holiday.
    expect(workingDaysIn('2026-10-01', '2026-10-31', RULES)).toBe(26);
  });
});

describe('unpaidHalfDaysInMonth', () => {
  it('uses the stored half days for a request inside the month', () => {
    expect(
      unpaidHalfDaysInMonth(
        [leave('2026-10-05', '2026-10-06', 4)],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(4);
  });

  it('ignores a request outside the month', () => {
    expect(
      unpaidHalfDaysInMonth(
        [leave('2026-09-10', '2026-09-11', 4)],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(0);
  });

  it('recounts only the part in the month for a request that crosses the edge', () => {
    // 30 Sep (Wed) to 2 Oct (Fri): 1 and 2 Oct are in October.
    expect(
      unpaidHalfDaysInMonth(
        [leave('2026-09-30', '2026-10-02', 6)],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(4);
  });

  it('keeps a half day only at the request’s own end, not at the month edge', () => {
    // Half first day (30 Sep) is outside October; half last day (2 Oct) is inside it.
    expect(
      unpaidHalfDaysInMonth(
        [
          leave('2026-09-30', '2026-10-02', 4, {
            startHalf: true,
            endHalf: true,
          }),
        ],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(3);
  });

  it('recounts only the part before the month end for a request that runs into the next month', () => {
    // Tue 29 Sep to Mon 5 Oct, Sunday off and the 20 Oct holiday: 29, 30 Sep and 1, 2, 3, 5 Oct count.
    const request = leave('2026-10-29', '2026-11-03', 8);
    // In October: 29, 30, 31 Oct (Thu, Fri, Sat) = 3 days.
    expect(
      unpaidHalfDaysInMonth([request], '2026-10-01', '2026-10-31', RULES),
    ).toBe(6);
    // The same request in November: 2 and 3 Nov (1 Nov is a Sunday) = 2 days.
    expect(
      unpaidHalfDaysInMonth([request], '2026-11-01', '2026-11-30', RULES),
    ).toBe(4);
  });

  it('keeps a half last day only in the month that holds it', () => {
    const request = leave('2026-10-30', '2026-11-02', 5, { endHalf: true });
    expect(
      unpaidHalfDaysInMonth([request], '2026-10-01', '2026-10-31', RULES),
    ).toBe(4);
    expect(
      unpaidHalfDaysInMonth([request], '2026-11-01', '2026-11-30', RULES),
    ).toBe(1);
  });

  it('counts a request that spans the whole month as its working days, and ignores one after it', () => {
    expect(
      unpaidHalfDaysInMonth(
        [leave('2026-09-15', '2026-11-15', 99)],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(52);
    expect(
      unpaidHalfDaysInMonth(
        [leave('2026-11-02', '2026-11-03', 4)],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(0);
  });

  it('is zero for no requests', () => {
    expect(unpaidHalfDaysInMonth([], '2026-10-01', '2026-10-31', RULES)).toBe(
      0,
    );
  });

  it('adds several requests', () => {
    expect(
      unpaidHalfDaysInMonth(
        [
          leave('2026-10-05', '2026-10-05', 2),
          leave('2026-10-08', '2026-10-08', 1, { startHalf: true }),
        ],
        '2026-10-01',
        '2026-10-31',
        RULES,
      ),
    ).toBe(3);
  });
});

describe('unpaidLeaveAmount', () => {
  it('is salary x days / working days', () => {
    expect(unpaidLeaveAmount(2_600_000, 4, 26)).toBe(200_000);
  });

  it('counts a half day as half', () => {
    expect(unpaidLeaveAmount(2_600_000, 1, 26)).toBe(50_000);
  });

  it('rounds half up to the paisa', () => {
    // 1,000 x 1 half day / (2 x 3) = 166.67 -> 167.
    expect(unpaidLeaveAmount(1_000, 1, 3)).toBe(167);
  });

  it('is zero without unpaid days or without a working day', () => {
    expect(unpaidLeaveAmount(2_600_000, 0, 26)).toBe(0);
    expect(unpaidLeaveAmount(2_600_000, 4, 0)).toBe(0);
  });

  it('rounds exactly at the half paisa and places no remainder beyond one paisa', () => {
    // 100 x 1 / (2 x 4) = 12.5 -> 13; 100 x 3 / 8 = 37.5 -> 38; 101 x 1 / 8 = 12.625 -> 13.
    expect(unpaidLeaveAmount(100, 1, 4)).toBe(13);
    expect(unpaidLeaveAmount(100, 3, 4)).toBe(38);
    expect(unpaidLeaveAmount(101, 1, 4)).toBe(13);
    // 99 x 1 / 8 = 12.375 -> 12.
    expect(unpaidLeaveAmount(99, 1, 4)).toBe(12);
  });

  it('adds up to the salary when every working day is unpaid, with no paisa lost to rounding', () => {
    // 26 working days, each day 2 half days: the whole month is salary exactly.
    for (const salary of [2_600_001, 1_234_567, 2_147_483_647]) {
      expect(unpaidLeaveAmount(salary, 52, 26)).toBe(salary);
    }
  });

  it('never passes the salary', () => {
    expect(unpaidLeaveAmount(1_000, 100, 10)).toBe(1_000);
  });
});
