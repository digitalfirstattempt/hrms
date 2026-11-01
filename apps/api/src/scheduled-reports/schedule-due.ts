import type { ScheduleFrequency } from '@fa/shared';
import { kolkataMinuteOfDay } from '../auth/shift.js';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthEndOf,
  monthStartOf,
  nextMonthStartOf,
} from '../common/date-only.js';

/** When a schedule is due (T-811): the columns of `scheduled_reports` that say so. All times are India time. */
export type Cadence = {
  frequency: ScheduleFrequency;
  /** ISO weekday, 1 Monday to 7 Sunday: set for WEEKLY. */
  weekday: number | null;
  /** 1 to 28: set for MONTHLY. */
  dayOfMonth: number | null;
  /** Minutes after midnight. */
  sendMinute: number;
};

const MS_PER_MINUTE = 60_000;

/** ISO weekday (1 Monday to 7 Sunday) of a `YYYY-MM-DD` day. */
function isoWeekday(day: string): number {
  const sunday0 = new Date(`${day}T00:00:00Z`).getUTCDay();
  return sunday0 === 0 ? 7 : sunday0;
}

function dueInstant(day: string, sendMinute: number): Date {
  return new Date(indiaDayStart(day).getTime() + sendMinute * MS_PER_MINUTE);
}

/** The `dayOfMonth` of the month that holds `day`, as `YYYY-MM-DD`. */
function dayInMonth(day: string, dayOfMonth: number): string {
  return `${monthStartOf(day).slice(0, 8)}${String(dayOfMonth).padStart(2, '0')}`;
}

/**
 * The most recent due time at or before `now`. A weekly schedule is due on its weekday, a monthly one
 * on its day of the month (never later than the 28th, so every month has it), at `sendMinute`.
 */
export function latestDue(cadence: Cadence, now: Date): Date {
  const today = indiaDay(now);
  const minute = kolkataMinuteOfDay(now);
  if (cadence.frequency === 'WEEKLY') {
    const weekday = cadence.weekday ?? 1;
    let day = addDays(today, -((isoWeekday(today) - weekday + 7) % 7));
    if (day === today && minute < cadence.sendMinute) day = addDays(day, -7);
    return dueInstant(day, cadence.sendMinute);
  }
  const dayOfMonth = cadence.dayOfMonth ?? 1;
  let day = dayInMonth(today, dayOfMonth);
  if (day > today || (day === today && minute < cadence.sendMinute)) {
    day = dayInMonth(addDays(monthStartOf(today), -1), dayOfMonth);
  }
  return dueInstant(day, cadence.sendMinute);
}

/** The due time after `due` (a time `latestDue` returned). */
export function followingDue(cadence: Cadence, due: Date): Date {
  const day = indiaDay(due);
  if (cadence.frequency === 'WEEKLY') {
    return dueInstant(addDays(day, 7), cadence.sendMinute);
  }
  return dueInstant(
    dayInMonth(nextMonthStartOf(day), cadence.dayOfMonth ?? 1),
    cadence.sendMinute,
  );
}

/**
 * The dates a run covers, inclusive India days: a weekly run the seven days before the day it is
 * due, a monthly run the whole calendar month before it.
 */
export function reportDates(
  frequency: ScheduleFrequency,
  due: Date,
): { from: string; to: string } {
  const day = indiaDay(due);
  if (frequency === 'WEEKLY') {
    return { from: addDays(day, -7), to: addDays(day, -1) };
  }
  const from = monthStartOf(addDays(monthStartOf(day), -1));
  return { from, to: monthEndOf(from) };
}
