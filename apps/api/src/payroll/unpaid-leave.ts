import { addDays } from '../common/date-only.js';
import {
  countLeaveHalfDays,
  isOffDay,
  type DayRules,
} from '../leave-policy/working-days.js';

/** An approved leave request of an unpaid type, as payroll reads it (T-761, D-084). */
export interface UnpaidLeave {
  /** First and last day off, `YYYY-MM-DD`, both included. */
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  /** Half days stored when the request was made (D-078, T-760). */
  halfDays: number;
}

/** Working days (neither a weekly off nor a holiday) from `first` to `last`, `YYYY-MM-DD`. */
export function workingDaysIn(
  first: string,
  last: string,
  rules: DayRules,
): number {
  let count = 0;
  for (let day = first; day <= last; day = addDays(day, 1)) {
    if (!isOffDay(day, rules)) count += 1;
  }
  return count;
}

/**
 * Half days of unpaid leave that fall in the month `first` to `last` (D-084). A request inside the
 * month counts its stored `halfDays`, so a later policy change leaves it alone (D-078). One that
 * crosses a month edge is counted again for its part in this month with today's rules: the half-day
 * ends only count when that end really is the request's own first or last day.
 */
export function unpaidHalfDaysInMonth(
  leaves: readonly UnpaidLeave[],
  first: string,
  last: string,
  rules: DayRules,
): number {
  let total = 0;
  for (const leave of leaves) {
    if (leave.endDate < first || leave.startDate > last) continue;
    if (leave.startDate >= first && leave.endDate <= last) {
      total += leave.halfDays;
      continue;
    }
    const start = leave.startDate < first ? first : leave.startDate;
    const end = leave.endDate > last ? last : leave.endDate;
    total += countLeaveHalfDays(start, end, rules, {
      startHalf: start === leave.startDate && leave.startHalf,
      endHalf: end === leave.endDate && leave.endHalf,
    });
  }
  return total;
}

/**
 * Pay taken off for unpaid leave (D-084): salary x unpaid half days / (2 x working days of the
 * month), rounded half-up to the paisa in integer maths, never above the salary. A month with no
 * working day takes nothing off (no day to be absent from).
 */
export function unpaidLeaveAmount(
  salaryPaise: number,
  unpaidHalfDays: number,
  workingDays: number,
): number {
  if (unpaidHalfDays <= 0 || workingDays <= 0) return 0;
  const perHalfMonth = 2 * workingDays;
  const amount = Math.floor(
    (salaryPaise * unpaidHalfDays + perHalfMonth / 2) / perHalfMonth,
  );
  return Math.min(amount, salaryPaise);
}
