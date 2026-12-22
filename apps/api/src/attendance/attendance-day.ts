import {
  isShiftExempt,
  type AttendanceStatus,
  type BreakCategory,
  type Role,
} from '@fa/shared';
import {
  isWithinShift,
  kolkataMinuteOfDay,
  type ShiftMinutes,
} from '../auth/shift.js';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

const MINUTES_PER_DAY = 24 * 60;
const MAX_IDLE_BACKDATE_MS = 12 * 60 * 60 * 1000;

/**
 * The business day a check-in or check-out at `now` belongs to, `YYYY-MM-DD` (T-402, D-033): the
 * India date, except in the after-midnight part of an overnight shift (22:00 to 06:00 at 02:00),
 * which belongs to the day the shift started.
 */
export function attendanceDay(shift: ShiftMinutes, now: Date): string {
  const today = indiaDay(now);
  const { shiftStartMinute: start, shiftEndMinute: end } = shift;
  if (start === null || end === null || end > start) return today;
  return kolkataMinuteOfDay(now) < end ? addDays(today, -1) : today;
}

/**
 * The two days that can be someone's business day at `now` (`attendanceDay`): yesterday for an overnight shift after midnight,
 * else today. A reader of many people loads both and picks each person's with `attendanceDay` (T-2507).
 */
export function openDays(now: Date): [yesterday: Date, today: Date] {
  const today = indiaDay(now);
  return [toDbDate(addDays(today, -1)), toDbDate(today)];
}

/**
 * `attendanceDay` as a filter: the attendance rows that are on their person's business day at `now` (T-2507). For counts;
 * `fields` is `prisma.user.fields`, to compare a shift's end with its start.
 */
export function onOpenDay(
  now: Date,
  fields: Prisma.UserFieldRefs,
): Prisma.AttendanceDayWhereInput {
  const [yesterday, today] = openDays(now);
  const minute = kolkataMinuteOfDay(now);
  return {
    OR: [
      {
        day: yesterday,
        user: {
          shiftStartMinute: { gte: fields.shiftEndMinute },
          shiftEndMinute: { gt: minute },
        },
      },
      {
        day: today,
        user: {
          OR: [
            { shiftStartMinute: null },
            { shiftEndMinute: null },
            { shiftStartMinute: { lt: fields.shiftEndMinute } },
            { shiftEndMinute: { lte: minute } },
          ],
        },
      },
    ],
  };
}

/**
 * Whether a check-in is possible at `now`: always for the Owner and anyone with no shift, else only
 * inside the shift (D-028). Outside it the person can only close a day that is still open.
 */
export function canCheckInNow(
  user: ShiftMinutes & { role: Role },
  now: Date,
): boolean {
  const { shiftStartMinute: start, shiftEndMinute: end } = user;
  if (start === null || end === null || isShiftExempt(user.role)) return true;
  return isWithinShift(start, end, kolkataMinuteOfDay(now));
}

/**
 * Minutes after the shift start at a check-in at `now`; 0 means on time. A check-in within `graceMinutes` of the start
 * (the person's late mark grace, T-2149, NEW-018; 0 = none, as D-033) is on time; a later one keeps all its minutes.
 * Null when no shift applies: none set, the Owner (never held to a shift, D-028), or `now` outside
 * the shift (only the Owner can be signed in then).
 */
export function lateMinutes(
  user: ShiftMinutes & { role: Role },
  now: Date,
  graceMinutes = 0,
): number | null {
  const { shiftStartMinute: start, shiftEndMinute: end } = user;
  if (start === null || end === null || isShiftExempt(user.role)) return null;
  const minute = kolkataMinuteOfDay(now);
  if (!isWithinShift(start, end, minute)) return null;
  const late = (minute - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return late <= graceMinutes ? 0 : late;
}

/** A break inside a day; `endedAt` is null while it is open. */
export interface DayBreak {
  startedAt: Date;
  endedAt: Date | null;
}

/** A break with what it was called and whether it is the time away after a sign-out (T-2043, D-2160). */
export interface CategorisedBreak extends DayBreak {
  category: BreakCategory;
  signedOut: boolean;
}

/** Minutes per break category, the time away after a sign-out left out (T-2043). */
export type BreakTotals = Record<BreakCategory, number>;

/** Zero minutes in every category. */
export function noBreakTotals(): BreakTotals {
  return { BREAK: 0, LUNCH: 0, TEA: 0 };
}

/**
 * Whole minutes per break category on a day (T-2043, ORG-059). Only breaks that have ended, or that end with the
 * day's check-out, count (`until` = the check-out, else null for an open day); `signedOut` breaks are not breaks.
 */
export function breakTotals(
  breaks: CategorisedBreak[],
  until: Date | null,
): BreakTotals {
  const totals = noBreakTotals();
  for (const b of breaks) {
    const end = b.endedAt ?? until;
    if (b.signedOut || !end) continue;
    totals[b.category] += Math.max(0, end.getTime() - b.startedAt.getTime());
  }
  for (const key of Object.keys(totals) as BreakCategory[]) {
    totals[key] = Math.floor(totals[key] / 60_000);
  }
  return totals;
}

/**
 * Whole minutes signed in on a closed day (T-2043, ORG-059): check-in to check-out less the time away after a
 * sign-out (`signedOut` breaks). Breaks taken while signed in count. Null until the day has a check-out.
 */
export function loggedInMinutes(
  checkInAt: Date,
  checkOutAt: Date | null,
  breaks: CategorisedBreak[],
): number | null {
  if (!checkOutAt) return null;
  const span = Math.floor(
    (checkOutAt.getTime() - checkInAt.getTime()) / 60_000,
  );
  const away = breakMinutes(
    breaks.filter((b) => b.signedOut),
    checkOutAt,
  );
  return Math.max(0, span - away);
}

/** Whole minutes spent on breaks; an open break counts up to `until` (check-out, else now). */
export function breakMinutes(breaks: DayBreak[], until: Date): number {
  const ms = breaks.reduce(
    (sum, b) =>
      sum + Math.max(0, (b.endedAt ?? until).getTime() - b.startedAt.getTime()),
    0,
  );
  return Math.floor(ms / 60_000);
}

/** Minutes a day may spend on each kind of break (T-2041); 0 = no allowance checked. Plain breaks have none. */
export interface BreakAllowances {
  LUNCH: number;
  TEA: number;
}

/**
 * Whole minutes of lunch and tea past the day's allowances (T-2041, ORG-058): each kind's total for the
 * day (an open break counts to `until`) less its allowance. A 40-minute lunch on a 30-minute allowance
 * is 10. Plain and automatic breaks (BREAK) have no allowance.
 */
export function breakExcessMinutes(
  breaks: (DayBreak & { category: BreakCategory })[],
  until: Date,
  allowances: BreakAllowances,
): number {
  return (['LUNCH', 'TEA'] as const).reduce((sum, category) => {
    const allowance = allowances[category];
    if (allowance <= 0) return sum;
    const used = breakMinutes(
      breaks.filter((b) => b.category === category),
      until,
    );
    return sum + Math.max(0, used - allowance);
  }, 0);
}

/**
 * Whole minutes from check-in to check-out without the breaks (T-818, D-156); null while still
 * checked in. Check-out closes an open break, so a checked-out day has none open.
 */
export function workedMinutes(
  checkInAt: Date,
  checkOutAt: Date | null,
  breaks: DayBreak[] = [],
): number | null {
  if (!checkOutAt) return null;
  const span = Math.floor(
    (checkOutAt.getTime() - checkInAt.getTime()) / 60_000,
  );
  return Math.max(0, span - breakMinutes(breaks, checkOutAt));
}

/**
 * When an idle break that the browser says began at `idleSince` really starts (T-818, D-156): the
 * client's time, held between the latest of the check-in, the end of the last break and 12 hours
 * ago, and `now`. A person can only shorten their own hours by lying, and never overlap a break.
 */
export function idleBreakStart(
  idleSince: Date,
  floors: Date[],
  now: Date,
): Date {
  const floor = Math.max(
    now.getTime() - MAX_IDLE_BACKDATE_MS,
    ...floors.map((d) => d.getTime()),
  );
  return new Date(
    Math.min(Math.max(idleSince.getTime(), floor), now.getTime()),
  );
}

/**
 * When the shift of business day `day` ends (T-2042): the shift end that day, India time, or the next day's
 * for an overnight shift (end at or before start). With no shift, the end of the India day.
 */
export function shiftEndAt(day: string, shift: ShiftMinutes): Date {
  const { shiftStartMinute: start, shiftEndMinute: end } = shift;
  if (start === null || end === null) return indiaDayStart(addDays(day, 1));
  const base = indiaDayStart(end > start ? day : addDays(day, 1));
  return new Date(base.getTime() + end * 60_000);
}

/** The breaks cut at `until`, so worked minutes to a shift end never count a break after it (T-2042). */
export function breaksUntil(breaks: DayBreak[], until: Date): DayBreak[] {
  const cap = until.getTime();
  return breaks.map((b) => ({
    startedAt: new Date(Math.min(b.startedAt.getTime(), cap)),
    endedAt: new Date(Math.min((b.endedAt ?? until).getTime(), cap)),
  }));
}

/** Where someone is on a day: a check-in wins over approved leave (they came in after all). */
export function attendanceStatus(
  record: { checkOutAt: Date | null } | null,
  onLeave: boolean,
): AttendanceStatus {
  if (record) return record.checkOutAt ? 'CHECKED_OUT' : 'CHECKED_IN';
  return onLeave ? 'ON_LEAVE' : 'NOT_CHECKED_IN';
}

/** An approved leave that covers a day, with which ends are only half (T-760, D-078). */
export interface CoveringLeave {
  startDate: Date;
  endDate: Date;
  startHalf: boolean;
  endHalf: boolean;
}

/** Whether `leave`, which covers `day`, covers only half of it: its half first or last day. */
export function isHalfOn(leave: CoveringLeave, day: Date): boolean {
  return (
    (leave.startHalf && leave.startDate.getTime() === day.getTime()) ||
    (leave.endHalf && leave.endDate.getTime() === day.getTime())
  );
}

/**
 * Whether approved leave takes the whole of `day` (T-760, D-078): the person is expected on a day
 * of half-day leave, so it is not "on leave" for `attendanceStatus`, the directory or the team
 * board; those read `isHalfOn` to mark the half.
 */
export function onFullLeave(leave: CoveringLeave | null, day: Date): boolean {
  return leave !== null && !isHalfOn(leave, day);
}

/** The one definition of a late arrival (D-035): any minute after the shift start, no grace. */
export function isLate(lateMinutes: number | null): boolean {
  return lateMinutes !== null && lateMinutes > 0;
}
