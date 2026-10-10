import type { AttendanceStatus } from '@fa/shared';
import { addDays, toDbDate } from '../common/date-only.js';
import { attendanceStatus, isLate, workedMinutes } from './attendance-day.js';

/** One calendar month: first and last day and every day between, `YYYY-MM-DD`. */
export interface MonthRange {
  first: string;
  last: string;
  days: string[];
}

/** The days of `month` (`YYYY-MM`, already validated). February in a leap year has 29. */
export function monthRange(month: string): MonthRange {
  const first = `${month}-01`;
  const start = toDbDate(first);
  const length = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const days = Array.from({ length }, (_, i) => addDays(first, i));
  return { first, last: days[length - 1], days };
}

export interface MonthRecord {
  day: Date;
  checkInAt: Date;
  checkOutAt: Date | null;
  lateMinutes: number | null;
}

export interface MonthLeave {
  startDate: Date;
  endDate: Date;
}

export interface MonthDay {
  day: string;
  status: AttendanceStatus;
  future: boolean;
  late: boolean;
  lateMinutes: number | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  workedMinutes: number | null;
  onLeave: boolean;
}

export interface MonthSummary {
  daysPresent: number;
  daysLate: number;
  daysOnLeave: number;
  openDays: number;
  workedMinutes: number;
}

const ymd = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Folds a month's rows into one entry per calendar day plus totals (T-421, D-034). The summary
 * is computed from the same `days` it returns, so the totals always match the rows:
 * - present = a day with a check-in; a leave day with a check-in counts here once (not as leave);
 * - on leave = approved leave and no check-in (`status` ON_LEAVE); `onLeave` is true on both;
 * - late = present with `isLate`; open = checked in, no check-out yet;
 * - hours = sum of `workedMinutes` over days with a check-out (no break deduction).
 * A day with nothing is NOT_CHECKED_IN, never counted as absent (no weekly-off or holiday model,
 * T-419). `today` is the India business day: later days are `future`.
 */
export function foldMonth(
  range: MonthRange,
  records: MonthRecord[],
  leaves: MonthLeave[],
  today: string,
): { days: MonthDay[]; summary: MonthSummary } {
  const byDay = new Map(records.map((r) => [ymd(r.day), r]));
  const spans = leaves.map((l) => [ymd(l.startDate), ymd(l.endDate)]);
  const days = range.days.map((day): MonthDay => {
    const record = byDay.get(day) ?? null;
    const onLeave = spans.some(([start, end]) => start <= day && day <= end);
    return {
      day,
      status: attendanceStatus(record, onLeave),
      future: day > today,
      late: record ? isLate(record.lateMinutes) : false,
      lateMinutes: record?.lateMinutes ?? null,
      checkInAt: record?.checkInAt.toISOString() ?? null,
      checkOutAt: record?.checkOutAt?.toISOString() ?? null,
      workedMinutes: record
        ? workedMinutes(record.checkInAt, record.checkOutAt)
        : null,
      onLeave,
    };
  });
  const present = days.filter((d) => d.checkInAt !== null);
  return {
    days,
    summary: {
      daysPresent: present.length,
      daysLate: present.filter((d) => d.late).length,
      daysOnLeave: days.filter((d) => d.status === 'ON_LEAVE').length,
      openDays: present.filter((d) => d.checkOutAt === null).length,
      workedMinutes: days.reduce((sum, d) => sum + (d.workedMinutes ?? 0), 0),
    },
  };
}
