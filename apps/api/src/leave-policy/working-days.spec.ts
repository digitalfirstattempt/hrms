import { countLeaveHalfDays, isOffDay, weekdayOf } from './working-days.js';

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
