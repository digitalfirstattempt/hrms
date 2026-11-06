import { addDays, monthEndOf, monthStartOf } from '../common/date-only.js';
import { weekdayOf } from '../leave-policy/working-days.js';

/**
 * Which part of a month's component amount one payslip carries (T-521, D-101). A monthly payslip
 * carries all of it; a weekly one is week `index` (0-based) of the `weeks` Mondays in the month its
 * Monday falls in.
 */
export interface MonthShare {
  index: number;
  weeks: number;
}

/** A monthly payslip: the whole month. */
export const WHOLE_MONTH: MonthShare = { index: 0, weeks: 1 };

/** The share of the week starting on Monday `week` (`YYYY-MM-DD`): its place among the Mondays of its month. */
export function weekShareOf(week: string): MonthShare {
  const mondays = mondaysOfMonth(week);
  const index = mondays.indexOf(week);
  if (index < 0) throw new Error(`${week} is not a Monday.`);
  return { index, weeks: mondays.length };
}

/** The Mondays (`YYYY-MM-DD`) of the month `day` falls in, in order. */
export function mondaysOfMonth(day: string): string[] {
  const mondays: string[] = [];
  const last = monthEndOf(day);
  for (let d = monthStartOf(day); d <= last; d = addDays(d, 1)) {
    if (weekdayOf(d) === 1) mondays.push(d);
  }
  return mondays;
}

/**
 * A month's amount split evenly across its weeks (D-101), rounded down to the paisa; the paise left
 * over go to the last week, so the weeks of a month add up to the month's amount exactly.
 */
export function shareOfMonth(amountPaise: number, share: MonthShare): number {
  const each = Math.floor(amountPaise / share.weeks);
  return share.index === share.weeks - 1
    ? amountPaise - each * (share.weeks - 1)
    : each;
}
