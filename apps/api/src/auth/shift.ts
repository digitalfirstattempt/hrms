import { ForbiddenException } from '@nestjs/common';
import { isShiftExempt, ON_LEAVE, OUTSIDE_SHIFT, type Role } from '@fa/shared';

/** A shift as stored on `users` (T-106, D-028): minutes after midnight, Asia/Kolkata. */
export type ShiftMinutes = {
  shiftStartMinute: number | null;
  shiftEndMinute: number | null;
};

const MINUTES_PER_DAY = 24 * 60;

/** `HH:MM`, 24-hour, 00:00 to 23:59. The wire format of a shift time. */
export const SHIFT_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const KOLKATA_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Minutes after midnight in Asia/Kolkata at `now` (0 to 1439). */
export function kolkataMinuteOfDay(now: Date): number {
  const parts = KOLKATA_TIME.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value);
  return hour * 60 + minute;
}

/** `600` → `'10:00'`. */
export function formatShiftTime(minute: number): string {
  const hh = String(Math.floor(minute / 60)).padStart(2, '0');
  const mm = String(minute % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** `'10:00'` → `600`. The input has passed `SHIFT_TIME_PATTERN`. */
export function parseShiftTime(time: string): number {
  const [hh, mm] = time.split(':').map(Number);
  return hh * 60 + mm;
}

/**
 * Whether `minute` is inside the shift: from the start (included) to the end (excluded). An end
 * before the start is an overnight shift (22:00 to 06:00 covers 23:00 and 05:00).
 */
export function isWithinShift(
  start: number,
  end: number,
  minute: number,
): boolean {
  const m = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

/** 403 for a sign-in or request outside the caller's shift. The body carries `code: OUTSIDE_SHIFT`. */
export class OutsideShiftException extends ForbiddenException {
  constructor(start: number, end: number) {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code: OUTSIDE_SHIFT,
      message: `You can use the app only during your shift, ${formatShiftTime(start)} to ${formatShiftTime(end)} India time.`,
    });
  }
}

/** 403 for a sign-in or request on a full day of approved leave. The body carries `code: ON_LEAVE`. */
export class OnLeaveException extends ForbiddenException {
  constructor() {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code: ON_LEAVE,
      message:
        'You are on approved leave today. Ask your manager for a sign-in window if you must work.',
    });
  }
}

/**
 * Throws `OutsideShiftException` when this person has a shift and `now` is outside it. No shift
 * means no window; the Owner is never held to one (`SHIFT_EXEMPT_ROLES`).
 */
export function assertWithinShift(
  user: ShiftMinutes & { role: Role },
  now: Date,
): void {
  const { shiftStartMinute: start, shiftEndMinute: end } = user;
  if (start === null || end === null || isShiftExempt(user.role)) return;
  if (!isWithinShift(start, end, kolkataMinuteOfDay(now))) {
    throw new OutsideShiftException(start, end);
  }
}
