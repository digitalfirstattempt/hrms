import { dayRulesFor, holidayAppliesTo } from '../leave-policy/working-days.js';
import { foldMonth, monthRange } from './attendance-month.js';
import {
  compOffHalfDays,
  halfDayThreshold,
  isShortDay,
  shiftLengthMinutes,
} from './half-day.js';

const NINE_TO_SIX = { shiftStartMinute: 9 * 60, shiftEndMinute: 18 * 60 };
const NIGHT = { shiftStartMinute: 22 * 60, shiftEndMinute: 6 * 60 };
const NO_SHIFT = { shiftStartMinute: null, shiftEndMinute: null };

describe('half-day threshold (T-2190, D-22190)', () => {
  it('is the rule value, or half the shift for 0, and none without a shift', () => {
    expect(shiftLengthMinutes(NINE_TO_SIX)).toBe(540);
    expect(shiftLengthMinutes(NIGHT)).toBe(480);
    expect(halfDayThreshold(0, NINE_TO_SIX)).toBe(270);
    expect(halfDayThreshold(0, NIGHT)).toBe(240);
    expect(halfDayThreshold(300, NINE_TO_SIX)).toBe(300);
    expect(halfDayThreshold(300, NO_SHIFT)).toBe(300);
    expect(halfDayThreshold(0, NO_SHIFT)).toBeNull();
  });

  it('makes a worked day under the threshold a half day, never a day with no time or no threshold', () => {
    expect(isShortDay(269, 270)).toBe(true);
    expect(isShortDay(270, 270)).toBe(false);
    expect(isShortDay(0, 270)).toBe(false);
    expect(isShortDay(null, 270)).toBe(false);
    expect(isShortDay(10, null)).toBe(false);
  });

  it('credits a full day of comp-off for a full day and half for a short one', () => {
    expect(compOffHalfDays(480, 270)).toBe(2);
    expect(compOffHalfDays(200, 270)).toBe(1);
    expect(compOffHalfDays(200, null)).toBe(2);
    expect(compOffHalfDays(0, 270)).toBe(0);
    expect(compOffHalfDays(null, 270)).toBe(0);
  });
});

describe('department holidays (T-2190, D-22190)', () => {
  it('applies a holiday with no departments to everyone and one with departments only to them', () => {
    expect(holidayAppliesTo([], null)).toBe(true);
    expect(holidayAppliesTo([], 'Sales')).toBe(true);
    expect(holidayAppliesTo(['Sales'], ' sales ')).toBe(true);
    expect(holidayAppliesTo(['Field  Ops'], 'field ops')).toBe(true);
    expect(holidayAppliesTo(['Sales'], 'Accounts')).toBe(false);
    expect(holidayAppliesTo(['Sales'], null)).toBe(false);
  });

  it('narrows the agency holidays to a person', () => {
    const agency = {
      weeklyOffs: [0],
      weeklyOffScopes: [],
      holidays: new Map([
        ['2026-10-02', { name: 'Gandhi Jayanti', departments: [] }],
        ['2026-10-05', { name: 'Sales offsite', departments: ['Sales'] }],
      ]),
    };
    const of = (department: string | null) => ({
      id: 'u1',
      employeeType: 'FULL_TIME' as const,
      department,
    });
    expect([...dayRulesFor(agency, of('Sales')).holidays.keys()]).toEqual([
      '2026-10-02',
      '2026-10-05',
    ]);
    expect([...dayRulesFor(agency, of('Accounts')).holidays.keys()]).toEqual([
      '2026-10-02',
    ]);
    expect([...dayRulesFor(agency, of(null)).holidays.keys()]).toEqual([
      '2026-10-02',
    ]);
  });
});

describe('foldMonth half days and comp-off (T-2190)', () => {
  const range = monthRange('2026-10');
  const rec = (
    day: string,
    hours: number,
    extra: { shortfallStatus?: 'APPROVED'; compOffHalfDays?: number } = {},
  ) => ({
    day: new Date(`${day}T00:00:00.000Z`),
    checkInAt: new Date(`${day}T04:00:00.000Z`),
    checkOutAt: new Date(
      new Date(`${day}T04:00:00.000Z`).getTime() + hours * 3_600_000,
    ),
    lateMinutes: 0,
    ...extra,
  });

  it('counts a short day by the threshold and a day half by both rules once', () => {
    const { days, summary } = foldMonth(
      range,
      [
        rec('2026-10-05', 3),
        rec('2026-10-06', 3, { shortfallStatus: 'APPROVED' }),
        rec('2026-10-07', 8),
        rec('2026-10-08', 6, { shortfallStatus: 'APPROVED' }),
      ],
      [],
      '2026-10-31',
      undefined,
      270,
    );
    expect(days[4]).toMatchObject({ shortDayHalfDay: true, halfDay: true });
    expect(days[5]).toMatchObject({
      shortDayHalfDay: true,
      shortfallHalfDay: true,
      halfDay: true,
    });
    expect(days[6]).toMatchObject({ shortDayHalfDay: false, halfDay: false });
    expect(summary).toMatchObject({
      daysPresent: 4,
      shortDayHalfDays: 2,
      shortfallHalfDays: 2,
      halfDays: 3,
    });
  });

  it('never makes a half day without a threshold or before check-out', () => {
    const open = { ...rec('2026-10-05', 1), checkOutAt: null };
    const { summary } = foldMonth(
      range,
      [open, rec('2026-10-06', 1)],
      [],
      '2026-10-31',
    );
    expect(summary.shortDayHalfDays).toBe(0);
    const withThreshold = foldMonth(
      range,
      [open],
      [],
      '2026-10-31',
      undefined,
      270,
    );
    expect(withThreshold.summary.shortDayHalfDays).toBe(0);
  });

  it('adds the comp-off each day earned', () => {
    const { days, summary } = foldMonth(
      range,
      [
        rec('2026-10-02', 8, { compOffHalfDays: 2 }),
        rec('2026-10-03', 3, { compOffHalfDays: 1 }),
      ],
      [],
      '2026-10-31',
    );
    expect(days[1].compOffDays).toBe(1);
    expect(days[2].compOffDays).toBe(0.5);
    expect(summary.compOffDays).toBe(1.5);
  });
});
