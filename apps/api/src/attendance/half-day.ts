import type { ShiftMinutes } from '../auth/shift.js';

const MINUTES_PER_DAY = 24 * 60;

/** A shift's length in minutes; an overnight shift (end at or before start) runs past midnight. Null with no shift. */
export function shiftLengthMinutes(shift: ShiftMinutes): number | null {
  const { shiftStartMinute: start, shiftEndMinute: end } = shift;
  if (start === null || end === null) return null;
  return end > start ? end - start : end + MINUTES_PER_DAY - start;
}

/**
 * The worked minutes under which a person's day is a half day (T-2190, D-22190): the rule value (scoped, else
 * `attendance.halfDayThresholdMinutes`), or for 0 half the person's shift, rounded down. Null when there is no
 * threshold (0 and no shift).
 */
export function halfDayThreshold(
  ruleValue: number,
  shift: ShiftMinutes,
): number | null {
  if (ruleValue > 0) return ruleValue;
  const length = shiftLengthMinutes(shift);
  return length === null ? null : Math.floor(length / 2);
}

/** A checked-out day with some worked time under the threshold counts as a half day. */
export function isShortDay(
  worked: number | null,
  threshold: number | null,
): boolean {
  return (
    worked !== null && worked > 0 && threshold !== null && worked < threshold
  );
}

/**
 * The comp-off credit, in half days, for work on a holiday (T-2190, D-22190): 2 for a full day, 1 for a day under the
 * half-day threshold, 0 for no worked time.
 */
export function compOffHalfDays(
  worked: number | null,
  threshold: number | null,
): 0 | 1 | 2 {
  if (worked === null || worked <= 0) return 0;
  return isShortDay(worked, threshold) ? 1 : 2;
}
