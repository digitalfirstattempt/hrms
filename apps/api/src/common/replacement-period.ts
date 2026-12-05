import { addDays } from './date-only.js';

/**
 * Whether the stored end day of a replacement period (`joining day + replacement days`, `replacementEndsOn`) still
 * counts as inside the period (T-2439, D-22439, assumed default, Owner may revise). `true`: a drop on the end day is
 * inside, and the period is over (a vendor payout due, a client reminder released) from the day after. Flip this one
 * constant to make the end day the first day outside; every check below follows it. Days are `YYYY-MM-DD` India days
 * (`indiaDay` in `date-only.ts`).
 */
export const REPLACEMENT_LAST_DAY_INSIDE = true;

/** The stored end day of a period of `days` from `joiningDay` (the value kept in `replacementEndsOn`). */
export function replacementPeriodEnd(joiningDay: string, days: number): string {
  return addDays(joiningDay, days);
}

/** The last day inside a period that ends on `endsOn`, for a sentence ("ended on ..."). */
export function lastDayInsideReplacementPeriod(
  endsOn: string,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): string {
  return lastDayInside ? endsOn : addDays(endsOn, -1);
}

/** The first day the period that ends on `endsOn` is over. */
export function replacementPeriodOverFrom(
  endsOn: string,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): string {
  return lastDayInside ? addDays(endsOn, 1) : endsOn;
}

/** True when `day` lies in the period from `joiningDay` (inside) to `endsOn`. */
export function isInsideReplacementPeriod(
  day: string,
  joiningDay: string,
  endsOn: string,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): boolean {
  if (day < joiningDay) return false;
  return lastDayInside ? day <= endsOn : day < endsOn;
}

/** True when the period that ends on `endsOn` is over on `today`. */
export function replacementPeriodOver(
  endsOn: string,
  today: string,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): boolean {
  return lastDayInside ? endsOn < today : endsOn <= today;
}

/** The `replacementEndsOn` filter for a period still open on `today` (a `@db.Date` value); twin of `replacementPeriodOver`. */
export function replacementOpenWhere(
  today: Date,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): { gte: Date } | { gt: Date } {
  return lastDayInside ? { gte: today } : { gt: today };
}

/** The `replacementEndsOn` filter for a period over on `today` (a `@db.Date` value); twin of `replacementPeriodOver`. */
export function replacementOverWhere(
  today: Date,
  lastDayInside = REPLACEMENT_LAST_DAY_INSIDE,
): { lt: Date } | { lte: Date } {
  return lastDayInside ? { lt: today } : { lte: today };
}
