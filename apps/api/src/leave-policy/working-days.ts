import { addDays, toDbDate } from '../common/date-only.js';

/** The weekday of a business day, 0 = Sunday to 6 = Saturday (the numbers the weekly offs use). */
export function weekdayOf(day: string): number {
  return toDbDate(day).getUTCDay();
}

/** What makes a day not count as leave (T-419, D-078). */
export interface DayRules {
  /** Weekdays that are off for everyone, 0 = Sunday to 6 = Saturday. */
  weeklyOffs: readonly number[];
  /** Holiday dates (`YYYY-MM-DD`) with their names. */
  holidays: ReadonlyMap<string, string>;
}

/** Whether `day` (`YYYY-MM-DD`) is a weekly off or a holiday. */
export function isOffDay(day: string, rules: DayRules): boolean {
  return rules.weeklyOffs.includes(weekdayOf(day)) || rules.holidays.has(day);
}

/**
 * Leave days in `start` to `end`, both included, `YYYY-MM-DD`: every calendar day that is not a
 * weekly off and not a holiday. Zero when the whole range is off. The caller bounds the range
 * (`MAX_LEAVE_DAYS`) before counting.
 */
export function countLeaveDays(
  start: string,
  end: string,
  rules: DayRules,
): number {
  let count = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (!isOffDay(day, rules)) count += 1;
  }
  return count;
}
