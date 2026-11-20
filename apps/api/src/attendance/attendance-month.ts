import type { AttendanceStatus } from '@fa/shared';
import { addDays, fromDbDate, monthEndOf } from '../common/date-only.js';
import type { DayRules } from '../leave-policy/working-days.js';
import { weekdayOf } from '../leave-policy/working-days.js';
import {
  attendanceStatus,
  breakTotals,
  isLate,
  loggedInMinutes,
  noBreakTotals,
  workedMinutes,
  type BreakTotals,
  type CategorisedBreak,
} from './attendance-day.js';
import { isShortDay } from './half-day.js';

/** One calendar month: first and last day and every day between, `YYYY-MM-DD`. */
export interface MonthRange {
  first: string;
  last: string;
  days: string[];
}

/** The days of `month` (`YYYY-MM`, already validated). February in a leap year has 29. */
export function monthRange(month: string): MonthRange {
  const first = `${month}-01`;
  const last = monthEndOf(first);
  const length = Number(last.slice(8));
  const days = Array.from({ length }, (_, i) => addDays(first, i));
  return { first, last, days };
}

export interface MonthRecord {
  day: Date;
  checkInAt: Date;
  checkOutAt: Date | null;
  /** Closed by signing out (T-2043); left out by callers that do not show it (the export). */
  checkOutBySignOut?: boolean;
  lateMinutes: number | null;
  breaks?: CategorisedBreak[];
  /** The day's active-hours shortfall decision, when it has one (T-1634). */
  shortfallStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  /** The comp-off credit the day earned, in half days (T-2190); left out = none. */
  compOffHalfDays?: number;
}

export interface MonthLeave {
  startDate: Date;
  endDate: Date;
  startHalf: boolean;
  endHalf: boolean;
}

export interface MonthDay {
  day: string;
  status: AttendanceStatus;
  future: boolean;
  late: boolean;
  lateMinutes: number | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  /** The check-out was written by signing out (T-2043, T-2092). */
  checkOutBySignOut: boolean;
  workedMinutes: number | null;
  /** Check-in to check-out less the time signed out (T-2043); null until the day has a check-out. */
  loggedInMinutes: number | null;
  /** Minutes per break category (T-2043); zeros on a day with no check-in. */
  breakMinutes: BreakTotals;
  onLeave: boolean;
  /** The day is on approved leave as only a half day (T-760, D-078). `onLeave` is true too. */
  leaveHalf: boolean;
  /** The holiday's name when the day is a company holiday (T-419), else null. */
  holiday: string | null;
  /** The day of the week is a weekly off for everyone (T-419). */
  weeklyOff: boolean;
  /** The manager approved the active-hours shortfall, so the day counts as a half day (T-1726, D-1726). */
  shortfallHalfDay: boolean;
  /**
   * A working day checked out with fewer worked minutes than the half-day threshold (T-2190, D-22190); half the
   * threshold on a half-day leave day. Never on a holiday, a weekly off or a whole leave day.
   */
  shortDayHalfDay: boolean;
  /** The day counts as a half day, by either rule (counted once); only ever on a working day. */
  halfDay: boolean;
  /** The comp-off credit this day earned for work on a holiday: 0, 0.5 or 1 day (T-2190, D-22190). */
  compOffDays: number;
}

export interface MonthSummary {
  daysPresent: number;
  daysLate: number;
  /** Leave days, a half-day leave counting 0.5. */
  daysOnLeave: number;
  openDays: number;
  workedMinutes: number;
  /** Sum of logged-in minutes over days with a check-out (T-2043). */
  loggedInMinutes: number;
  /** Break minutes per category over the month (T-2043). */
  breakMinutes: BreakTotals;
  /** Days whose approved shortfall makes them a half day (T-1726). Pending and rejected ones never count. */
  shortfallHalfDays: number;
  /** Checked-out working days under the half-day threshold (T-2190). */
  shortDayHalfDays: number;
  /** Days that count as a half day by either rule, each once: what pay and leave read (T-2190, D-22190). */
  halfDays: number;
  /** Comp-off earned this month for work on holidays, in days (T-2190). */
  compOffDays: number;
}

/**
 * Folds a month's rows into one entry per calendar day plus totals (T-421, D-035). The summary
 * is computed from the same `days` it returns, so the totals always match the rows:
 * - present = a day with a check-in; a leave day with a check-in counts here once (not as leave);
 * - on leave = approved whole-day leave and no check-in (`status` ON_LEAVE); `onLeave` is true on both; a
 *   half-day leave (T-760, D-078) is never ON_LEAVE (the person is expected the other half): it marks
 *   `leaveHalf` and counts 0.5 in `daysOnLeave`, check-in or not;
 * - late = present with `isLate`; open = checked in, no check-out yet;
 * - hours = sum of `workedMinutes` over days with a check-out (breaks taken out, D-156); logged-in time and break
 *   minutes per category (T-2043, D-2161) are summed the same way;
 * - half day from a shortfall = the manager approved the day's active-hours shortfall (T-1726); pending and
 *   rejected never do; half day from a short day = checked out with some worked minutes under
 *   `halfDayThresholdMinutes` (T-2190, D-22190; null = no threshold); `halfDays` counts a day half by either once.
 *   Both count only on a working day: never on a holiday (its work earns comp-off instead), a weekly off or a whole
 *   leave day. A half-day leave day is half a day already, so it is short under half the threshold, and an approved
 *   shortfall (judged against a whole day's target) does not make it a half day again;
 * - comp-off = the credit stored for the day's holiday work (T-2190), in days;
 * A day with nothing is NOT_CHECKED_IN, never counted as absent. Holidays and weekly offs (T-419,
 * D-078) only mark the day (`holiday`, `weeklyOff`); they change no status and no total.
 * `today` is the India business day: later days are `future`.
 */
export function foldMonth(
  range: MonthRange,
  records: MonthRecord[],
  leaves: MonthLeave[],
  today: string,
  rules: DayRules = { weeklyOffs: [], holidays: new Map() },
  halfDayThresholdMinutes: number | null = null,
): { days: MonthDay[]; summary: MonthSummary } {
  const byDay = new Map(records.map((r) => [fromDbDate(r.day), r]));
  const spans = leaves.map((l) => ({
    start: fromDbDate(l.startDate),
    end: fromDbDate(l.endDate),
    startHalf: l.startHalf,
    endHalf: l.endHalf,
  }));
  const days = range.days.map((day): MonthDay => {
    const record = byDay.get(day) ?? null;
    const span = spans.find((l) => l.start <= day && day <= l.end);
    const onLeave = span !== undefined;
    const leaveHalf =
      span !== undefined &&
      ((day === span.start && span.startHalf) ||
        (day === span.end && span.endHalf));
    const worked = record
      ? workedMinutes(record.checkInAt, record.checkOutAt, record.breaks)
      : null;
    const holiday = rules.holidays.get(day) ?? null;
    const weeklyOff = rules.weeklyOffs.includes(weekdayOf(day));
    const workingDay =
      holiday === null && !weeklyOff && !(onLeave && !leaveHalf);
    const threshold =
      leaveHalf && halfDayThresholdMinutes !== null
        ? Math.floor(halfDayThresholdMinutes / 2)
        : halfDayThresholdMinutes;
    const shortfallHalfDay = record?.shortfallStatus === 'APPROVED';
    const shortDayHalfDay =
      workingDay && record?.checkOutAt != null && isShortDay(worked, threshold);
    return {
      day,
      status: attendanceStatus(record, onLeave && !leaveHalf),
      future: day > today,
      late: record ? isLate(record.lateMinutes) : false,
      lateMinutes: record?.lateMinutes ?? null,
      checkInAt: record?.checkInAt.toISOString() ?? null,
      checkOutAt: record?.checkOutAt?.toISOString() ?? null,
      checkOutBySignOut: Boolean(
        record?.checkOutAt && record.checkOutBySignOut,
      ),
      workedMinutes: worked,
      loggedInMinutes: record
        ? loggedInMinutes(
            record.checkInAt,
            record.checkOutAt,
            record.breaks ?? [],
          )
        : null,
      breakMinutes: record
        ? breakTotals(record.breaks ?? [], record.checkOutAt)
        : noBreakTotals(),
      onLeave,
      leaveHalf,
      holiday,
      weeklyOff,
      shortfallHalfDay,
      shortDayHalfDay,
      halfDay:
        shortDayHalfDay || (shortfallHalfDay && workingDay && !leaveHalf),
      compOffDays: (record?.compOffHalfDays ?? 0) / 2,
    };
  });
  const present = days.filter((d) => d.checkInAt !== null);
  return {
    days,
    summary: {
      daysPresent: present.length,
      daysLate: present.filter((d) => d.late).length,
      daysOnLeave: days.reduce(
        (sum, d) => sum + (d.leaveHalf ? 0.5 : d.status === 'ON_LEAVE' ? 1 : 0),
        0,
      ),
      openDays: present.filter((d) => d.checkOutAt === null).length,
      workedMinutes: days.reduce((sum, d) => sum + (d.workedMinutes ?? 0), 0),
      loggedInMinutes: days.reduce(
        (sum, d) => sum + (d.loggedInMinutes ?? 0),
        0,
      ),
      breakMinutes: days.reduce((sum, d) => {
        for (const key of Object.keys(sum) as (keyof BreakTotals)[]) {
          sum[key] += d.breakMinutes[key];
        }
        return sum;
      }, noBreakTotals()),
      shortfallHalfDays: days.filter((d) => d.shortfallHalfDay).length,
      shortDayHalfDays: days.filter((d) => d.shortDayHalfDay).length,
      halfDays: days.filter((d) => d.halfDay).length,
      compOffDays: days.reduce((sum, d) => sum + d.compOffDays, 0),
    },
  };
}
