/** What a leave type says about its yearly allowance (T-419, T-762, D-087). */
export interface AllowanceRule {
  /** Days a year; null = no cap. */
  yearlyAllowanceDays: number | null;
  /** Most unused days of the year before that add to this year's allowance; 0 = none. */
  carryForwardDays: number;
  /** A person who joined this year gets the months left, not the whole allowance. */
  prorateFirstYear: boolean;
}

/** The year of a `YYYY-MM-DD` day. */
const yearOf = (day: string): number => Number(day.slice(0, 4));

/**
 * The allowance for `year` before carry-forward: the whole yearly allowance, or, when the type
 * pro-rates and the person joined in `year`, the allowance by the months left (the joining month
 * counts in full), rounded down to a half day. Null = no cap. A person with no joining date, or
 * who joined in another year, gets the whole allowance.
 */
export function baseAllowance(
  rule: AllowanceRule,
  year: number,
  joiningDate: string | null,
): number | null {
  const { yearlyAllowanceDays: allowance } = rule;
  if (allowance === null) return null;
  if (!rule.prorateFirstYear || !joiningDate || yearOf(joiningDate) !== year) {
    return allowance;
  }
  const monthsLeft = 13 - Number(joiningDate.slice(5, 7));
  // allowance x monthsLeft / 12 in half-day steps, using integers so .5 stays exact.
  return Math.floor((allowance * monthsLeft) / 6) / 2;
}

/**
 * Days carried into `year` from the year before: the unused part of last year's allowance
 * (`usedLastYear` = approved days that started then), at most `carryForwardDays`. Nothing for a
 * type without carry-forward or an allowance, or for a person who joined in `year` or later (they
 * had no year before). One year only: carried days are not carried again, because last year's
 * allowance here is its own allowance without what came in.
 */
export function carriedDays(
  rule: AllowanceRule,
  year: number,
  joiningDate: string | null,
  usedLastYear: number,
): number {
  if (rule.carryForwardDays === 0) return 0;
  if (joiningDate && yearOf(joiningDate) >= year) return 0;
  const lastYear = baseAllowance(rule, year - 1, joiningDate);
  if (lastYear === null) return 0;
  return Math.min(rule.carryForwardDays, Math.max(lastYear - usedLastYear, 0));
}
