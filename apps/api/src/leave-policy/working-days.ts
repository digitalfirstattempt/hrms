import { departmentKey } from '@fa/shared';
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

/** A holiday as stored (T-2190, D-22190): its name and the departments it is for, as typed; empty = everyone. */
export interface HolidayRule {
  name: string;
  departments: readonly string[];
}

/** The agency's weekly offs and every holiday of a range, before they are narrowed to one person's department. */
export interface AgencyDayRules {
  weeklyOffs: readonly number[];
  holidays: ReadonlyMap<string, HolidayRule>;
}

/** Whether a holiday for `departments` (empty = everyone) is a holiday for a person of `department`. */
export function holidayAppliesTo(
  departments: readonly string[],
  department: string | null,
): boolean {
  if (departments.length === 0) return true;
  if (!department) return false;
  const key = departmentKey(department);
  return key !== '' && departments.some((d) => departmentKey(d) === key);
}

/**
 * The day rules of a person of `department` (null = none, so only the holidays for everyone): the weekly offs, and
 * the holidays for everyone or for their department (T-2190, D-22190).
 */
export function dayRulesFor(
  rules: AgencyDayRules,
  department: string | null,
): DayRules {
  const holidays = new Map<string, string>();
  for (const [day, holiday] of rules.holidays) {
    if (holidayAppliesTo(holiday.departments, department)) {
      holidays.set(day, holiday.name);
    }
  }
  return { weeklyOffs: rules.weeklyOffs, holidays };
}

/** Whether `day` (`YYYY-MM-DD`) is a weekly off or a holiday. */
export function isOffDay(day: string, rules: DayRules): boolean {
  return rules.weeklyOffs.includes(weekdayOf(day)) || rules.holidays.has(day);
}

/** Which ends of a leave request are only a half day (T-760, D-078). */
export interface HalfEnds {
  startHalf: boolean;
  endHalf: boolean;
}

/**
 * Leave in HALF days (2 = one day) in `start` to `end`, both included, `YYYY-MM-DD`: every calendar
 * day that is not a weekly off and not a holiday counts 2, or 1 when it is the first day and
 * `startHalf`, or the last day and `endHalf` (a single day is half when either is set). A half
 * day on an off day counts nothing. Zero when the whole range is off. The caller bounds the range
 * (`MAX_LEAVE_DAYS`) before counting.
 */
export function countLeaveHalfDays(
  start: string,
  end: string,
  rules: DayRules,
  half: HalfEnds = { startHalf: false, endHalf: false },
): number {
  let count = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (isOffDay(day, rules)) continue;
    const isHalf =
      (day === start && half.startHalf) || (day === end && half.endHalf);
    count += isHalf ? 1 : 2;
  }
  return count;
}
