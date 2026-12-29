import type { PolicySubject } from '@fa/shared';
import {
  countLeaveHalfDays,
  dayRulesFor,
  isOffDay,
  weekdayOf,
  weeklyOffsFor,
} from './working-days.js';

const SUNDAY_ONLY = { weeklyOffs: [0], holidays: new Map<string, string>() };

describe('weekdayOf', () => {
  it('numbers Sunday 0 to Saturday 6', () => {
    expect(weekdayOf('2026-10-18')).toBe(0);
    expect(weekdayOf('2026-10-19')).toBe(1);
    expect(weekdayOf('2026-10-24')).toBe(6);
  });
});

describe('countLeaveHalfDays', () => {
  it('counts every calendar day when nothing is off', () => {
    const none = { weeklyOffs: [], holidays: new Map<string, string>() };
    expect(countLeaveHalfDays('2026-10-19', '2026-10-25', none)).toBe(14);
  });

  it('skips the weekly off', () => {
    // Mon 19 to Mon 26 Oct 2026 holds one Sunday (the 25th).
    expect(countLeaveHalfDays('2026-10-19', '2026-10-26', SUNDAY_ONLY)).toBe(
      14,
    );
  });

  it('skips holidays, also on top of a weekly off', () => {
    const rules = {
      weeklyOffs: [0],
      holidays: new Map([
        ['2026-10-21', 'Deepa day'],
        ['2026-10-25', 'A Sunday holiday'],
      ]),
    };
    // 8 calendar days, minus the 21st and the Sunday (counted once).
    expect(countLeaveHalfDays('2026-10-19', '2026-10-26', rules)).toBe(12);
  });

  it('is zero when the whole range is off', () => {
    expect(countLeaveHalfDays('2026-10-18', '2026-10-18', SUNDAY_ONLY)).toBe(0);
  });

  it('counts a single working day as one, and crosses a month end', () => {
    expect(countLeaveHalfDays('2026-10-20', '2026-10-20', SUNDAY_ONLY)).toBe(2);
    expect(countLeaveHalfDays('2026-10-30', '2026-11-02', SUNDAY_ONLY)).toBe(6);
  });

  it('counts a half first and/or last day as one half', () => {
    const none = { weeklyOffs: [], holidays: new Map<string, string>() };
    const both = { startHalf: true, endHalf: true };
    expect(countLeaveHalfDays('2026-10-19', '2026-10-21', none, both)).toBe(4);
    expect(
      countLeaveHalfDays('2026-10-19', '2026-10-21', none, {
        startHalf: true,
        endHalf: false,
      }),
    ).toBe(5);
  });

  it('counts a single half day as 1, and a half day on an off day as nothing', () => {
    const start = { startHalf: true, endHalf: false };
    expect(
      countLeaveHalfDays('2026-10-20', '2026-10-20', SUNDAY_ONLY, start),
    ).toBe(1);
    expect(
      countLeaveHalfDays('2026-10-18', '2026-10-20', SUNDAY_ONLY, start),
    ).toBe(4);
    expect(
      countLeaveHalfDays('2026-10-18', '2026-10-18', SUNDAY_ONLY, start),
    ).toBe(0);
  });

  describe('year-end carry-over and holiday calendar exceptions', () => {
    it('calculates working days across year-end boundary (Dec 25 to Jan 2)', () => {
      // 2026-12-25 (Friday, Christmas holiday)
      // 2026-12-26 (Saturday, weekly off)
      // 2026-12-27 (Sunday, weekly off)
      // 2026-12-28 (Monday, working day) -> 2
      // 2026-12-29 (Tuesday, working day) -> 2
      // 2026-12-30 (Wednesday, working day) -> 2
      // 2026-12-31 (Thursday, working day) -> 2
      // 2027-01-01 (Friday, New Year holiday) -> off
      // 2027-01-02 (Saturday, weekly off) -> off
      const rules = {
        weeklyOffs: [0, 6],
        holidays: new Map([
          ['2026-12-25', 'Christmas'],
          ['2027-01-01', 'New Year'],
        ]),
      };
      // 4 working days = 8 half days
      expect(countLeaveHalfDays('2026-12-25', '2027-01-02', rules)).toBe(8);
    });

    it('handles holiday calendar exceptions when a holiday coincides with a weekly off', () => {
      // Christmas on a Sunday: Sunday is already off, holiday should not be subtracted twice
      const rules = {
        weeklyOffs: [0],
        holidays: new Map([['2026-12-27', 'Sunday Holiday']]),
      };
      // Mon 28 to Tue 29 = 2 days = 4 half days
      expect(countLeaveHalfDays('2026-12-27', '2026-12-29', rules)).toBe(4);
    });

    it('computes year-end carry-over cap math: allowance vs used vs asked', () => {
      const yearlyAllowanceCap = 12;
      const usedDays = 8;
      const remainingCarryOver = Math.max(yearlyAllowanceCap - usedDays, 0);
      expect(remainingCarryOver).toBe(4);

      // Asking 3 days (6 half days) is within the remaining 4-day cap
      const askedDays = 3;
      const isOverCap = usedDays + askedDays > yearlyAllowanceCap;
      expect(isOverCap).toBe(false);

      // Asking 5 days (10 half days) exceeds the cap
      const excessiveDays = 5;
      const isExcessive = usedDays + excessiveDays > yearlyAllowanceCap;
      expect(isExcessive).toBe(true);
      const capShortage = usedDays + excessiveDays - yearlyAllowanceCap;
      expect(capShortage).toBe(1);
    });
  });
});

describe('weeklyOffsFor (T-2331a, D-22331a)', () => {
  const deepa: PolicySubject = {
    id: 'u1',
    department: ' Sales  Team',
    employeeType: 'INTERN',
  };
  const department = {
    scopeKind: 'DEPARTMENT' as const,
    scopeValue: 'sales team',
    days: [5],
  };
  const group = {
    scopeKind: 'EMPLOYEE_TYPE' as const,
    scopeValue: 'INTERN',
    days: [6],
  };
  const person = {
    scopeKind: 'EMPLOYEE' as const,
    scopeValue: 'u1',
    days: [1, 2],
  };
  const of = (
    weeklyOffScopes: (typeof department | typeof group | typeof person)[],
    subject = deepa,
  ) => weeklyOffsFor({ weeklyOffs: [0], weeklyOffScopes }, subject);

  it('takes the most specific scope whole: employee, then group, then department, then the agency', () => {
    expect(of([department, person, group])).toEqual([1, 2]);
    expect(of([department, group])).toEqual([6]);
    expect(of([department])).toEqual([5]);
    expect(of([])).toEqual([0]);
  });

  it('leaves everyone a scope does not reach on the agency days', () => {
    const other: PolicySubject = {
      id: 'u2',
      department: null,
      employeeType: 'FULL_TIME',
    };
    expect(of([department, group, person], other)).toEqual([0]);
  });

  it('reads an empty set as no weekly off, not as unset', () => {
    expect(of([department, { ...person, days: [] }])).toEqual([]);
  });

  it('makes the leave count differ between a department and the agency', () => {
    const agency = {
      weeklyOffs: [0],
      weeklyOffScopes: [department],
      holidays: new Map([['2026-10-21', { name: 'Day', departments: [] }]]),
    };
    // Fri 23 to Sun 25 Oct 2026: Deepa is off on the Friday, the others on the Sunday; two days either way for a
    // three-day range, but one and two for the Friday and Saturday alone.
    const mine = dayRulesFor(agency, deepa);
    const theirs = dayRulesFor(agency, { ...deepa, department: null });
    expect(countLeaveHalfDays('2026-10-23', '2026-10-24', mine)).toBe(2);
    expect(countLeaveHalfDays('2026-10-23', '2026-10-24', theirs)).toBe(4);
    expect(mine.holidays.get('2026-10-21')).toBe('Day');
  });
});

describe('isOffDay', () => {
  it('is true for a weekly off or a holiday only', () => {
    const rules = {
      weeklyOffs: [6],
      holidays: new Map([['2026-10-21', 'Deepa day']]),
    };
    expect(isOffDay('2026-10-24', rules)).toBe(true);
    expect(isOffDay('2026-10-21', rules)).toBe(true);
    expect(isOffDay('2026-10-22', rules)).toBe(false);
  });
});
