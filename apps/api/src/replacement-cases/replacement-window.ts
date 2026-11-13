import { addDays, daysBetween } from '../common/date-only.js';

/**
 * The replacement period of a replacement joining (T-1650, FLOW-042, D-1181): it starts again from the replacement's
 * own joining date and keeps the length of the period the original placement was raised under. Null when the original
 * had no period.
 */
export function replacementWindowEnd(
  originalJoiningDay: string,
  originalEndsOn: string | null,
  replacementJoiningDay: string,
): string | null {
  if (originalEndsOn === null) return null;
  return addDays(
    replacementJoiningDay,
    daysBetween(originalJoiningDay, originalEndsOn),
  );
}

/** Days from `today` to the deadline; negative once it has passed. */
export function replacementDaysLeft(deadlineOn: string, today: string): number {
  return daysBetween(today, deadlineOn);
}
