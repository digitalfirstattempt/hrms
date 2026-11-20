import { isLate } from './attendance-day.js';
import { foldMonth, monthRange } from './attendance-month.js';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const t = (iso: string) => new Date(iso);

describe('monthRange', () => {
  it('lists every day of the month', () => {
    const range = monthRange('2026-10');
    expect(range.first).toBe('2026-10-01');
    expect(range.last).toBe('2026-10-31');
    expect(range.days).toHaveLength(31);
  });

  it('handles February, leap and not, and 30-day months', () => {
    expect(monthRange('2028-02').last).toBe('2028-02-29');
    expect(monthRange('2026-02').last).toBe('2026-02-28');
    expect(monthRange('2026-04').days).toHaveLength(30);
    expect(monthRange('2026-12').last).toBe('2026-12-31');
    expect(monthRange('2026-01').first).toBe('2026-01-01');
  });
});

describe('isLate', () => {
  it('is any minute after the shift start, and never when no shift applied', () => {
    expect(isLate(null)).toBe(false);
    expect(isLate(0)).toBe(false);
    expect(isLate(1)).toBe(true);
  });
});

describe('foldMonth', () => {
  const range = monthRange('2026-10');
  const today = '2026-10-10';

  it('gives one entry per calendar day; quiet days are NOT_CHECKED_IN, never absent', () => {
    const { days, summary } = foldMonth(range, [], [], today);
    expect(days).toHaveLength(31);
    expect(days.every((x) => x.status === 'NOT_CHECKED_IN')).toBe(true);
    expect(summary).toEqual({
      daysPresent: 0,
      daysLate: 0,
      daysOnLeave: 0,
      openDays: 0,
      workedMinutes: 0,
      loggedInMinutes: 0,
      breakMinutes: { BREAK: 0, LUNCH: 0, TEA: 0 },
      shortfallHalfDays: 0,
      shortDayHalfDays: 0,
      halfDays: 0,
      compOffDays: 0,
    });
  });

  it('marks days after today as future, today itself is not', () => {
    const { days } = foldMonth(range, [], [], today);
    expect(days[9].future).toBe(false);
    expect(days[10].future).toBe(true);
    expect(days[0].future).toBe(false);
  });

  it('counts late, open and worked minutes from the same rows', () => {
    const { days, summary } = foldMonth(
      range,
      [
        {
          day: d('2026-10-05'),
          checkInAt: t('2026-10-05T04:00:00Z'),
          checkOutAt: t('2026-10-05T12:30:00Z'),
          lateMinutes: 0,
        },
        {
          day: d('2026-10-06'),
          checkInAt: t('2026-10-06T04:45:00Z'),
          checkOutAt: t('2026-10-06T12:45:00Z'),
          lateMinutes: 45,
        },
        {
          day: d('2026-10-07'),
          checkInAt: t('2026-10-07T04:00:00Z'),
          checkOutAt: null,
          lateMinutes: null,
        },
      ],
      [],
      today,
    );
    expect(days[4]).toMatchObject({
      status: 'CHECKED_OUT',
      late: false,
      workedMinutes: 510,
    });
    expect(days[5]).toMatchObject({
      status: 'CHECKED_OUT',
      late: true,
      lateMinutes: 45,
      workedMinutes: 480,
    });
    expect(days[6]).toMatchObject({
      status: 'CHECKED_IN',
      workedMinutes: null,
    });
    expect(summary).toEqual({
      daysPresent: 3,
      daysLate: 1,
      daysOnLeave: 0,
      openDays: 1,
      workedMinutes: 990,
      loggedInMinutes: 990,
      breakMinutes: { BREAK: 0, LUNCH: 0, TEA: 0 },
      shortfallHalfDays: 0,
      shortDayHalfDays: 0,
      halfDays: 0,
      compOffDays: 0,
    });
  });

  it('clips leave that crosses the month boundary to the month', () => {
    const fromSeptember = foldMonth(
      range,
      [],
      [
        {
          startDate: d('2026-09-28'),
          endDate: d('2026-10-02'),
          startHalf: false,
          endHalf: false,
        },
      ],
      today,
    );
    expect(
      fromSeptember.days.filter((x) => x.onLeave).map((x) => x.day),
    ).toEqual(['2026-10-01', '2026-10-02']);
    expect(fromSeptember.summary.daysOnLeave).toBe(2);

    const intoNovember = foldMonth(
      range,
      [],
      [
        {
          startDate: d('2026-10-30'),
          endDate: d('2026-11-03'),
          startHalf: false,
          endHalf: false,
        },
      ],
      today,
    );
    expect(intoNovember.summary.daysOnLeave).toBe(2);
    expect(intoNovember.days[30].status).toBe('ON_LEAVE');
  });

  it('counts a leave day with a check-in once, as present, with the leave badge', () => {
    const { days, summary } = foldMonth(
      range,
      [
        {
          day: d('2026-10-08'),
          checkInAt: t('2026-10-08T04:00:00Z'),
          checkOutAt: t('2026-10-08T08:00:00Z'),
          lateMinutes: 0,
        },
      ],
      [
        {
          startDate: d('2026-10-07'),
          endDate: d('2026-10-08'),
          startHalf: false,
          endHalf: false,
        },
      ],
      today,
    );
    expect(days[7]).toMatchObject({ status: 'CHECKED_OUT', onLeave: true });
    expect(days[6]).toMatchObject({ status: 'ON_LEAVE', onLeave: true });
    expect(summary.daysPresent).toBe(1);
    expect(summary.daysOnLeave).toBe(1);
  });

  it('keeps an overnight shift on the day it started', () => {
    // Checked in 22:00 India on the 9th (16:30 UTC), out 06:00 on the 10th: 8 hours, day = 9th.
    const { days, summary } = foldMonth(
      range,
      [
        {
          day: d('2026-10-09'),
          checkInAt: t('2026-10-09T16:30:00Z'),
          checkOutAt: t('2026-10-10T00:30:00Z'),
          lateMinutes: 0,
        },
      ],
      [],
      today,
    );
    expect(days[8]).toMatchObject({
      status: 'CHECKED_OUT',
      workedMinutes: 480,
    });
    expect(days[9].status).toBe('NOT_CHECKED_IN');
    expect(summary.workedMinutes).toBe(480);
  });

  it('buckets add up: present + leave-only never exceed the days in the month', () => {
    const { days, summary } = foldMonth(
      range,
      [
        {
          day: d('2026-10-01'),
          checkInAt: t('2026-10-01T04:00:00Z'),
          checkOutAt: null,
          lateMinutes: 5,
        },
      ],
      [
        {
          startDate: d('2026-10-01'),
          endDate: d('2026-10-03'),
          startHalf: false,
          endHalf: false,
        },
      ],
      today,
    );
    expect(summary.daysPresent + summary.daysOnLeave).toBe(3);
    expect(days.filter((x) => x.status === 'NOT_CHECKED_IN')).toHaveLength(28);
  });

  it('marks holidays and weekly offs on the day without changing a status or a total (T-419)', () => {
    const rules = {
      weeklyOffs: [0],
      holidays: new Map([['2026-10-20', 'Deepa day']]),
    };
    const plain = foldMonth(range, [], [], today);
    const marked = foldMonth(range, [], [], today, rules);
    // 18 Oct 2026 is a Sunday.
    expect(marked.days[17]).toMatchObject({ weeklyOff: true, holiday: null });
    expect(marked.days[19]).toMatchObject({
      weeklyOff: false,
      holiday: 'Deepa day',
    });
    expect(marked.days[0]).toMatchObject({ weeklyOff: false, holiday: null });
    expect(marked.days.map((d) => d.status)).toEqual(
      plain.days.map((d) => d.status),
    );
    expect(marked.summary).toEqual(plain.summary);
  });

  it('marks a half-day first or last day and counts it 0.5', () => {
    const range = monthRange('2026-10');
    const { days, summary } = foldMonth(
      range,
      [],
      [
        {
          startDate: d('2026-10-05'),
          endDate: d('2026-10-07'),
          startHalf: true,
          endHalf: true,
        },
      ],
      '2026-10-31',
    );
    expect(
      days.filter((x) => x.onLeave).map((x) => [x.day, x.leaveHalf]),
    ).toEqual([
      ['2026-10-05', true],
      ['2026-10-06', false],
      ['2026-10-07', true],
    ]);
    expect(summary.daysOnLeave).toBe(2);
  });
});

describe('foldMonth: breaks (T-818, D-156)', () => {
  it('takes break minutes out of a day and of the month total', () => {
    const { days, summary } = foldMonth(
      monthRange('2026-10'),
      [
        {
          day: d('2026-10-05'),
          checkInAt: t('2026-10-05T04:00:00Z'),
          checkOutAt: t('2026-10-05T12:00:00Z'),
          lateMinutes: 0,
          breaks: [
            {
              startedAt: t('2026-10-05T06:00:00Z'),
              endedAt: t('2026-10-05T06:45:00Z'),
              category: 'BREAK',
              signedOut: false,
            },
          ],
        },
      ],
      [],
      '2026-10-10',
    );
    expect(days[4]?.workedMinutes).toBe(8 * 60 - 45);
    expect(summary.workedMinutes).toBe(8 * 60 - 45);
  });

  it('totals breaks per category and logged-in time, leaving the time signed out out (T-2043)', () => {
    const { days, summary } = foldMonth(
      monthRange('2026-10'),
      [
        {
          day: d('2026-10-05'),
          checkInAt: t('2026-10-05T04:00:00Z'),
          checkOutAt: t('2026-10-05T12:00:00Z'),
          lateMinutes: 0,
          breaks: [
            {
              startedAt: t('2026-10-05T07:00:00Z'),
              endedAt: t('2026-10-05T07:30:00Z'),
              category: 'LUNCH',
              signedOut: false,
            },
            {
              startedAt: t('2026-10-05T09:00:00Z'),
              endedAt: t('2026-10-05T09:10:00Z'),
              category: 'TEA',
              signedOut: false,
            },
            {
              startedAt: t('2026-10-05T10:00:00Z'),
              endedAt: t('2026-10-05T11:00:00Z'),
              category: 'BREAK',
              signedOut: true,
            },
          ],
        },
        {
          day: d('2026-10-06'),
          checkInAt: t('2026-10-06T04:00:00Z'),
          checkOutAt: null,
          lateMinutes: 0,
          breaks: [
            {
              startedAt: t('2026-10-06T05:00:00Z'),
              endedAt: t('2026-10-06T05:20:00Z'),
              category: 'LUNCH',
              signedOut: false,
            },
            {
              startedAt: t('2026-10-06T06:00:00Z'),
              endedAt: null,
              category: 'TEA',
              signedOut: false,
            },
          ],
        },
      ],
      [],
      '2026-10-10',
    );
    expect(days[4]?.breakMinutes).toEqual({ BREAK: 0, LUNCH: 30, TEA: 10 });
    expect(days[4]?.loggedInMinutes).toBe(8 * 60 - 60);
    expect(days[4]?.workedMinutes).toBe(8 * 60 - 100);
    // An open day: the ended lunch counts, the open tea does not yet, and no logged-in time.
    expect(days[5]?.breakMinutes).toEqual({ BREAK: 0, LUNCH: 20, TEA: 0 });
    expect(days[5]?.loggedInMinutes).toBeNull();
    expect(days[6]?.breakMinutes).toEqual({ BREAK: 0, LUNCH: 0, TEA: 0 });
    expect(summary.breakMinutes).toEqual({ BREAK: 0, LUNCH: 50, TEA: 10 });
    expect(summary.loggedInMinutes).toBe(8 * 60 - 60);
  });

  it('counts a half day only for an approved shortfall (T-1726)', () => {
    const range = monthRange('2026-10');
    const today = '2026-10-10';
    const rec = (
      day: string,
      shortfallStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | null,
    ) => ({
      day: d(day),
      checkInAt: t(`${day}T04:00:00Z`),
      checkOutAt: t(`${day}T10:00:00Z`),
      lateMinutes: 0,
      shortfallStatus,
    });
    const { days, summary } = foldMonth(
      range,
      [
        rec('2026-10-05', 'APPROVED'),
        rec('2026-10-06', 'REJECTED'),
        rec('2026-10-07', 'PENDING'),
        rec('2026-10-08', null),
      ],
      [],
      today,
    );
    expect(days.filter((x) => x.shortfallHalfDay).map((x) => x.day)).toEqual([
      '2026-10-05',
    ]);
    expect(summary.shortfallHalfDays).toBe(1);
    expect(summary.daysPresent).toBe(4);
  });
});

describe('foldMonth: half days only on working days (T-2190, D-22190)', () => {
  const range = monthRange('2026-10');
  const today = '2026-10-31';
  // 18 Oct 2026 is a Sunday (the weekly off), 20 Oct a holiday.
  const rules = {
    weeklyOffs: [0],
    holidays: new Map([['2026-10-20', 'Deepa day']]),
  };
  const rec = (
    day: string,
    hours: number,
    shortfallStatus: 'APPROVED' | null = null,
  ) => {
    const checkInAt = t(`${day}T04:00:00Z`);
    return {
      day: d(day),
      checkInAt,
      checkOutAt: new Date(checkInAt.getTime() + hours * 3_600_000),
      lateMinutes: 0,
      shortfallStatus,
    };
  };
  const leave = (day: string, half: boolean) => ({
    startDate: d(day),
    endDate: d(day),
    startHalf: half,
    endHalf: half,
  });
  const fold = (
    records: ReturnType<typeof rec>[],
    day = '2026-10-22',
    half = true,
  ) => foldMonth(range, records, [leave(day, half)], today, rules, 4 * 60);

  it('counts a short working day as a half day', () => {
    const { days, summary } = fold([rec('2026-10-21', 3)]);
    expect(days[20]).toMatchObject({ shortDayHalfDay: true, halfDay: true });
    expect(summary).toMatchObject({ shortDayHalfDays: 1, halfDays: 1 });
  });

  it('never counts short work on a holiday or a weekly off, even with an approved shortfall', () => {
    const { days, summary } = fold([
      rec('2026-10-20', 2, 'APPROVED'),
      rec('2026-10-18', 2, 'APPROVED'),
    ]);
    expect(days[19]).toMatchObject({
      holiday: 'Deepa day',
      shortDayHalfDay: false,
      halfDay: false,
    });
    expect(days[17]).toMatchObject({
      weeklyOff: true,
      shortDayHalfDay: false,
      halfDay: false,
    });
    expect(summary).toMatchObject({ shortDayHalfDays: 0, halfDays: 0 });
  });

  it('judges a half-day leave day against half the threshold, never against a whole-day shortfall', () => {
    const worked = fold([rec('2026-10-22', 3, 'APPROVED')]);
    expect(worked.days[21]).toMatchObject({
      leaveHalf: true,
      shortDayHalfDay: false,
      halfDay: false,
    });
    expect(worked.summary).toMatchObject({ halfDays: 0, daysOnLeave: 0.5 });
    const short = fold([rec('2026-10-22', 1)]);
    expect(short.days[21]).toMatchObject({
      shortDayHalfDay: true,
      halfDay: true,
    });
    expect(short.summary.halfDays).toBe(1);
  });

  it('never counts a whole leave day as a half day', () => {
    const { days, summary } = fold([rec('2026-10-23', 2)], '2026-10-23', false);
    expect(days[22]).toMatchObject({
      onLeave: true,
      shortDayHalfDay: false,
      halfDay: false,
    });
    expect(summary.halfDays).toBe(0);
  });
});
