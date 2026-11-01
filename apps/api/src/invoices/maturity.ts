import type { MaturityStatus } from '@fa/shared';
import { addDays, daysBetween, fromDbDate } from '../common/date-only.js';

/**
 * The day a placement matures for billing (T-802, D-137): the joining date plus the billing days
 * the joining was scheduled under. Derived on every read, never stored, so a moved joining date
 * moves it with no second write.
 */
export function maturesOn(joiningDate: Date, billingDays: number): string {
  return addDays(fromDbDate(joiningDate), billingDays);
}

/** `UPCOMING` before the maturity day, `DUE` from it (the day itself is due, as in the billable list). */
export function maturityStatus(matures: string, today: string): MaturityStatus {
  return matures > today ? 'UPCOMING' : 'DUE';
}

/** Whole days from today to the maturity day: positive = days left, 0 = today, negative = days overdue. */
export function daysToMaturity(matures: string, today: string): number {
  return daysBetween(today, matures);
}
