import {
  departmentKey,
  mostSpecific,
  type PolicyScope,
  type PolicySubject,
} from '@fa/shared';
import { addDays, toDbDate } from '../common/date-only.js';

/** The weekday of a business day, 0 = Sunday to 6 = Saturday (the numbers the weekly offs use). */
export function weekdayOf(day: string): number {
  return toDbDate(day).getUTCDay();
}

/** What makes a day not count as leave (T-419, D-078). */
export interface DayRules {
  /** Weekdays that are off for the person, 0 = Sunday to 6 = Saturday. */
  weeklyOffs: readonly number[];
  /** Holiday dates (`YYYY-MM-DD`) with their names. */
  holidays: ReadonlyMap<string, string>;
}

/** A holiday as stored (T-2190, D-22190): its name and the departments it is for, as typed; empty = everyone. */
export interface HolidayRule {
  name: string;
  departments: readonly string[];
}

/** The weekly offs of one department, employee group or employee (T-2331a, D-22331a). */
export interface WeeklyOffScope extends PolicyScope {
  days: readonly number[];
}

/** The agency's weekly offs, the scoped ones over them and every holiday of a range, before they are narrowed to one person. */
export interface AgencyDayRules {
  weeklyOffs: readonly number[];
  weeklyOffScopes: readonly WeeklyOffScope[];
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
 * The weekly offs of `person` (T-2331a, D-22331a): the days of the most specific scope that reaches them (employee, then
 * group, then department) replace the agency's days whole; with no scope, the agency's.
 */
export function weeklyOffsFor(
  rules: Pick<AgencyDayRules, 'weeklyOffs' | 'weeklyOffScopes'>,
  person: PolicySubject,
): readonly number[] {
  return mostSpecific(rules.weeklyOffScopes, person)?.days ?? rules.weeklyOffs;
}

/**
 * The day rules of `person`: their weekly offs (`weeklyOffsFor`), and the holidays for everyone or for their department
 * (T-2190, D-22190; with no department only those for everyone).
 */
export function dayRulesFor(
  rules: AgencyDayRules,
  person: PolicySubject,
): DayRules {
  const holidays = new Map<string, string>();
  for (const [day, holiday] of rules.holidays) {
    if (holidayAppliesTo(holiday.departments, person.department)) {
      holidays.set(day, holiday.name);
    }
  }
  return { weeklyOffs: weeklyOffsFor(rules, person), holidays };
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
