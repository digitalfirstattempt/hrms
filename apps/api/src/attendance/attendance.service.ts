import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { BreakCategory } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { formatShiftTime, type ShiftMinutes } from '../auth/shift.js';
import {
  attendancePeopleScope,
  attendanceScope,
} from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  sentenceDay,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { createNotifications } from '../common/create-notifications.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  attendanceDay,
  attendanceStatus,
  breakExcessMinutes,
  breakMinutes,
  breaksUntil,
  type BreakAllowances,
  canCheckInNow,
  idleBreakStart,
  isHalfOn,
  lateMinutes,
  onFullLeave,
  openDays,
  shiftEndAt,
  workedMinutes,
} from './attendance-day.js';
import { approvedLeaveOn, LEAVE_COVER_SELECT } from '../auth/leave-cover.js';
import { compOffHalfDays, halfDayThreshold } from './half-day.js';
import { dayRulesFor } from '../leave-policy/working-days.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  AttendanceRulesService,
  type AttendanceRules,
} from '../attendance-rules/attendance-rules.service.js';
import { POLICY_SUBJECT_SELECT } from '../common/policy-scope.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { foldMonth, monthRange } from './attendance-month.js';
import { SHORTFALL_SELECT, toShortfallResponse } from './shortfalls.service.js';
import type {
  AttendanceMonthResponse,
  AttendancePage,
  AttendanceRecord,
  AttendanceResponse,
  TeamAttendancePage,
  TodayAttendanceResponse,
} from './dto/attendance.response.js';
import type { MonthAttendanceQuery } from './dto/month-attendance.query.js';
import type {
  ListAttendanceQuery,
  TeamAttendanceQuery,
} from './dto/list-attendance.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** The sentence for the manager when a day ends under the active-hours target (ORG-060, D-1799). */
export function shortfallRaisedMessage(
  person: string,
  day: string,
  shortMinutes: number,
): string {
  const h = Math.floor(shortMinutes / 60);
  const m = shortMinutes % 60;
  const short = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  return `${person} finished ${sentenceDay(day)} ${short} under the hours target. Approve it as a half day or reject it.`;
}

/** What a log line may say of an error: its name, never its message (a Prisma message holds the query arguments). */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}

const ALREADY_IN = 'You have already checked in today.';
const ALREADY_ON_BREAK = 'You are already on a break.';

/** What the month view and the exports read of a break (T-2043). */
const MONTH_BREAK_SELECT = {
  startedAt: true,
  endedAt: true,
  category: true,
  signedOut: true,
} satisfies Prisma.AttendanceBreakSelect;

/** The fields of `AttendanceRecord`. */
const RECORD_SELECT = {
  id: true,
  day: true,
  checkInAt: true,
  checkOutAt: true,
  checkOutBySignOut: true,
  lateMinutes: true,
  breaks: {
    select: { startedAt: true, endedAt: true, category: true },
    orderBy: { startedAt: 'asc' },
  },
} satisfies Prisma.AttendanceDaySelect;

type RecordRow = Prisma.AttendanceDayGetPayload<{
  select: typeof RECORD_SELECT;
}>;

/** How many India days before today the shift-end sweep looks at (T-2042): covers overnight shifts and downtime. */
export const SWEEP_DAYS_BACK = 2;
const SWEEP_BATCH = 500;

/**
 * A session used within this long keeps the day open when another device signs out (T-2043, D-2160). A session's
 * `lastSeenAt` moves at most every 5 minutes on an active request, so 15 minutes is "in use now".
 */
export const SIGN_OUT_ACTIVE_MS = 15 * 60_000;

/** What the shortfall check needs of a day: its hours, the person's shift and agency, and their manager. */
const SHORTFALL_DAY_SELECT = {
  id: true,
  checkInAt: true,
  checkOutAt: true,
  checkOutBySignOut: true,
  day: true,
  breaks: { select: { startedAt: true, endedAt: true } },
  compOffCredit: { select: { id: true } },
  user: {
    select: {
      ...POLICY_SUBJECT_SELECT,
      name: true,
      agencyId: true,
      shiftStartMinute: true,
      shiftEndMinute: true,
      reportsTo: { select: { id: true, archivedAt: true } },
    },
  },
} satisfies Prisma.AttendanceDaySelect;

type ShortfallDay = Prisma.AttendanceDayGetPayload<{
  select: typeof SHORTFALL_DAY_SELECT;
}>;

type Shift = {
  shiftStartMinute: number | null;
  shiftEndMinute: number | null;
};

const SHIFT_SELECT = {
  shiftStartMinute: true,
  shiftEndMinute: true,
} as const;

/**
 * The caller's row for `day`, or, when `orPreviousOpen`, also the one of the day before while it
 * has no check-out. The newest day wins, so today's row (open or closed) always beats yesterday's.
 */
function rowWhere(
  userId: string,
  day: string,
  orPreviousOpen: boolean,
): Prisma.AttendanceDayWhereInput {
  if (!orPreviousOpen) return { userId, day: toDbDate(day) };
  return {
    userId,
    OR: [
      { day: toDbDate(day) },
      { day: toDbDate(addDays(day, -1)), checkOutAt: null },
    ],
  };
}

/**
 * Whether a day's worked time is final, so the sweep may credit its comp-off (T-2190, D-22190): the credit is written
 * once and never raised. A day closed by a manual check-out is final; one closed by a sign-out only once it is no longer
 * the person's attendance day, as a sign-in then can no longer reopen it (`reopenAfterSignOut`). An open day is never
 * final: its check-out credits it.
 */
function compOffFinal(
  row: {
    day: Date;
    checkOutAt: Date | null;
    checkOutBySignOut: boolean;
    user: ShiftMinutes;
  },
  now: Date,
): boolean {
  if (!row.checkOutAt) return false;
  if (!row.checkOutBySignOut) return true;
  return attendanceDay(row.user, now) > fromDbDate(row.day);
}

/** A person's lunch and tea allowances (T-2041, scoped by T-2149), for the excess on a day. */
function allowancesOf(rules: AttendanceRules | undefined): BreakAllowances {
  return {
    LUNCH: rules?.lunchAllowanceMinutes.value ?? 0,
    TEA: rules?.teaAllowanceMinutes.value ?? 0,
  };
}

/** One entry per id, first seen kept. */
function uniqueById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function toRecord(
  row: RecordRow,
  now: Date,
  allowances: BreakAllowances,
): AttendanceRecord {
  return {
    id: row.id,
    day: row.day.toISOString().slice(0, 10),
    checkInAt: row.checkInAt.toISOString(),
    checkOutAt: row.checkOutAt?.toISOString() ?? null,
    checkOutBySignOut: row.checkOutBySignOut,
    lateMinutes: row.lateMinutes,
    workedMinutes: workedMinutes(row.checkInAt, row.checkOutAt, row.breaks),
    breakMinutes: breakMinutes(row.breaks, row.checkOutAt ?? now),
    breakExcessMinutes: breakExcessMinutes(
      row.breaks,
      row.checkOutAt ?? now,
      allowances,
    ),
  };
}

function shiftTimes(shift: {
  shiftStartMinute: number | null;
  shiftEndMinute: number | null;
}) {
  return {
    shiftStart:
      shift.shiftStartMinute === null
        ? null
        : formatShiftTime(shift.shiftStartMinute),
    shiftEnd:
      shift.shiftEndMinute === null
        ? null
        : formatShiftTime(shift.shiftEndMinute),
  };
}

/**
 * Attendance (T-402, D-033, amended by D-156). The first sign-in of a business day writes the
 * check-in (`autoCheckIn`); `POST /attendance/check-in` is the fallback. One row per person per
 * business day. Idle time becomes an automatic break (`startIdleBreak`).
 */
@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: LeavePolicyService,
    private readonly settings: AppSettingsService,
    private readonly rules: AttendanceRulesService,
  ) {}

  /**
   * The caller's day: shift, status and the row, for the check-in / check-out buttons. With no row
   * for today, when check-in is closed (the shift is over) and the previous attendance day is still
   * open (an overnight shift read the next morning, or a day shift left open overnight), that open
   * row is shown instead, with its own `day`, so the person can check out. When a check-in is
   * possible the new day wins and the button is Check in.
   */
  async today(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const shift = await this.shiftOf(caller);
    const closeOnly = !canCheckInNow({ ...shift, role: caller.role }, now);
    const day = attendanceDay(shift, now);
    const record = await this.prisma.attendanceDay.findFirst({
      where: rowWhere(caller.id, day, closeOnly),
      orderBy: { day: 'desc' },
      select: RECORD_SELECT,
    });
    return this.dayView(
      caller,
      shift,
      record ? fromDbDate(record.day) : day,
      record,
      now,
    );
  }

  /** One day's response: the leave check for `day` and the status from `record`. */
  private async dayView(
    caller: Caller,
    shift: Shift,
    day: string,
    record: RecordRow | null,
    now: Date,
  ): Promise<TodayAttendanceResponse> {
    const rules = await this.rules.rulesOf(caller.agencyId, caller.id);
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { AND: [{ userId: caller.id }, approvedLeaveOn(toDbDate(day))] },
      select: LEAVE_COVER_SELECT,
    });
    const date = toDbDate(day);
    const onBreak =
      record && !record.checkOutAt
        ? await this.prisma.attendanceBreak.findFirst({
            where: { attendanceDayId: record.id, endedAt: null },
            select: { startedAt: true, auto: true, category: true },
          })
        : null;
    return {
      day,
      ...shiftTimes(shift),
      status: attendanceStatus(record, onFullLeave(leave, date)),
      leaveHalf: leave !== null && isHalfOn(leave, date),
      record: record ? toRecord(record, now, allowancesOf(rules)) : null,
      breakStartedAt: onBreak?.startedAt.toISOString() ?? null,
      breakAuto: onBreak?.auto ?? false,
      breakCategory: onBreak?.category ?? 'BREAK',
      idleMinutes: rules.idleMinutes.value,
    };
  }

  /**
   * Checks the caller in for today: the fallback button. 409 when they already did (a racing
   * second click hits the unique (user, day) index and gets the same sentence).
   */
  async checkIn(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const shift = await this.shiftOf(caller);
    if (!(await this.writeCheckIn(caller, shift, now))) {
      throw new ConflictException(ALREADY_IN);
    }
    return this.today(caller, now);
  }

  /**
   * Signing in marks the person present (T-818, D-156): writes today's check-in unless the day
   * already has a row (open or closed, so a check-out is never undone) or approved leave takes the
   * whole day (they use the button if they do come in). Never throws: a failure is logged and the
   * sign-in goes on, the button stays.
   */
  async autoCheckIn(caller: Caller, now = new Date()): Promise<void> {
    try {
      const shift = await this.shiftOf(caller);
      const day = toDbDate(attendanceDay(shift, now));
      const leave = await this.prisma.leaveRequest.findFirst({
        where: { AND: [{ userId: caller.id }, approvedLeaveOn(day)] },
        select: LEAVE_COVER_SELECT,
      });
      if (onFullLeave(leave, day)) return;
      await this.writeCheckIn(caller, shift, now);
    } catch (error) {
      this.logger.error(`Automatic check-in failed: ${errorName(error)}`);
    }
  }

  /**
   * Writes the check-in for the business day of `now`; false when the day already has a row. A row closed by a
   * sign-out (T-2043, D-2160) is opened again instead, and true is returned.
   */
  private async writeCheckIn(
    caller: Caller,
    shift: Shift,
    now: Date,
  ): Promise<boolean> {
    const date = toDbDate(attendanceDay(shift, now));
    const existing = await this.prisma.attendanceDay.findFirst({
      where: { userId: caller.id, day: date },
      select: {
        id: true,
        checkOutAt: true,
        checkOutBySignOut: true,
        shortfall: { select: { id: true } },
        compOffCredit: { select: { id: true } },
      },
    });
    if (existing) return this.reopenAfterSignOut(existing, now);
    // The late mark is frozen at check-in with the person's grace in force then (T-2149, NEW-018).
    const grace = (await this.rules.rulesOf(caller.agencyId, caller.id))
      .lateGraceMinutes.value;
    try {
      await this.prisma.attendanceDay.create({
        data: {
          userId: caller.id,
          day: date,
          checkInAt: now,
          lateMinutes: lateMinutes({ ...shift, role: caller.role }, now, grace),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
    return true;
  }

  /**
   * Opens a day again that a sign-out closed (T-2043, D-2160): clears the check-out and records the time away as a
   * `signedOut` break, so it counts as neither worked nor logged in. A day with a manual check-out, or one that
   * already has a shortfall or a comp-off credit (its hours were judged, T-2190), stays closed. The update is guarded on the check-out it read,
   * so two sign-ins at once open it once.
   */
  private async reopenAfterSignOut(
    day: {
      id: string;
      checkOutAt: Date | null;
      checkOutBySignOut: boolean;
      shortfall: { id: string } | null;
      compOffCredit: { id: string } | null;
    },
    now: Date,
  ): Promise<boolean> {
    const away = day.checkOutAt;
    if (!away || !day.checkOutBySignOut || day.shortfall || day.compOffCredit)
      return false;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.attendanceDay.updateMany({
        where: {
          id: day.id,
          checkOutAt: away,
          checkOutBySignOut: true,
          shortfall: null,
          compOffCredit: null,
        },
        data: { checkOutAt: null, checkOutBySignOut: false },
      });
      if (count === 0) return false;
      await tx.attendanceBreak.create({
        data: {
          attendanceDayId: day.id,
          startedAt: away,
          endedAt: now > away ? now : away,
          auto: true,
          signedOut: true,
        },
        select: { id: true },
      });
      return true;
    });
  }

  /**
   * Signing out records the check-out (T-2043, NEW-014, ORG-059, D-2160): when `userId` has no other session in use
   * (live and active in the last `SIGN_OUT_ACTIVE_MS`; a forgotten tab or a replaced cookie does not count), their open day (today's, or the previous one still open, like `checkOut`) is closed at `now` and any open
   * break ends with it. No shortfall is raised here: the person may sign in again the same day, and the shift-end
   * sweep judges the hours. Never throws: a failure is logged and the sign-out goes on.
   */
  async closeOnSignOut(userId: string, now = new Date()): Promise<void> {
    try {
      const live = await this.prisma.userSession.count({
        where: {
          userId,
          revokedAt: null,
          expiresAt: { gt: now },
          lastSeenAt: { gt: new Date(now.getTime() - SIGN_OUT_ACTIVE_MS) },
        },
      });
      if (live > 0) return;
      const shift = await this.shiftOf({ id: userId });
      const record = await this.prisma.attendanceDay.findFirst({
        where: {
          ...rowWhere(userId, attendanceDay(shift, now), true),
          checkOutAt: null,
        },
        orderBy: { day: 'desc' },
        select: { id: true, checkInAt: true },
      });
      if (!record || record.checkInAt > now) return;
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.attendanceDay.updateMany({
          where: { id: record.id, checkOutAt: null },
          data: { checkOutAt: now, checkOutBySignOut: true },
        });
        if (count === 0) return;
        await tx.attendanceBreak.updateMany({
          where: { attendanceDayId: record.id, endedAt: null },
          data: { endedAt: now },
        });
      });
    } catch (error) {
      this.logger.error(`Sign-out check-out failed: ${errorName(error)}`);
    }
  }

  /**
   * Checks the caller out: today's row, else the previous attendance day's row while it is still
   * open (the shift ended after midnight, or they forgot yesterday). Nothing older is closed.
   * 409 with no such row, or when it was already checked out.
   */
  async checkOut(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const shift = await this.shiftOf(caller);
    const day = attendanceDay(shift, now);
    const record = await this.prisma.attendanceDay.findFirst({
      where: rowWhere(caller.id, day, true),
      orderBy: { day: 'desc' },
      select: { id: true, checkOutAt: true },
    });
    if (!record) {
      throw new ConflictException(
        "You haven't checked in today. Check in first.",
      );
    }
    // Only a still-open row changes, so a second click racing this one gets the same 409. An open
    // break ends with the day (T-798, D-132), in the same transaction.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.attendanceDay.updateMany({
        where: { id: record.id, checkOutAt: null },
        data: { checkOutAt: now },
      });
      if (count === 0) {
        throw new ConflictException('You have already checked out today.');
      }
      await tx.attendanceBreak.updateMany({
        where: { attendanceDayId: record.id, endedAt: null },
        data: { endedAt: now },
      });
    });
    await this.raiseShortfall(caller, record.id, now);
    await this.creditCompOffOf(record.id, now);
    // Show the row that was closed, which may be the previous day's.
    const closed = await this.prisma.attendanceDay.findFirst({
      where: { id: record.id },
      select: RECORD_SELECT,
    });
    return this.dayView(
      caller,
      shift,
      closed ? fromDbDate(closed.day) : day,
      closed,
      now,
    );
  }

  /**
   * Raises a PENDING shortfall when the closed day's worked minutes (breaks out) are under the agency's
   * `attendance.activeHoursTargetMinutes` (T-1634). 0 = no target. One per day (unique); a repeat is a no-op.
   * Never fails the check-out: an error is logged.
   */
  private async raiseShortfall(
    caller: Caller,
    dayId: string,
    now: Date,
  ): Promise<void> {
    try {
      // The person's own target: their employee, group or department rule, else the agency's (T-2149).
      const target = (await this.rules.rulesOf(caller.agencyId, caller.id))
        .activeHoursTargetMinutes.value;
      if (target <= 0) return;
      const day = await this.prisma.attendanceDay.findFirst({
        where: { id: dayId },
        select: SHORTFALL_DAY_SELECT,
      });
      if (!day) return;
      await this.writeShortfall(
        day,
        target,
        workedMinutes(day.checkInAt, day.checkOutAt ?? now, day.breaks),
      );
    } catch (error) {
      this.logger.error(
        `Could not raise a shortfall for ${dayId}: ${errorName(error)}`,
      );
    }
  }

  /**
   * The shift-end sweep (T-2042, NEW-017, ORG-058): every attendance day of the last `SWEEP_DAYS_BACK` India days
   * with no shortfall yet whose shift has ended by `now` (`shiftEndAt`) gets the same check as check-out. A day still
   * open counts its hours to the shift end, so a person who never checks out is caught too; a closed one counts to
   * its check-out. The unique row per day means a later check-out, a second tick or a second API instance never
   * raises it again, and the manager's notice is written only by the insert that won. A holiday day's comp-off is
   * credited here only once its hours are final (`compOffFinal`): an open day waits for its check-out. Takes `now` as an argument;
   * `ShortfallSweepRunner` calls it. Returns how many shortfalls it raised.
   */
  async sweepShortfalls(now = new Date()): Promise<number> {
    const today = indiaDay(now);
    const where: Prisma.AttendanceDayWhereInput = {
      day: {
        gte: toDbDate(addDays(today, -SWEEP_DAYS_BACK)),
        lte: toDbDate(today),
      },
      shortfall: null,
      user: { archivedAt: null },
    };
    let raised = 0;
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.attendanceDay.findMany({
        where,
        select: SHORTFALL_DAY_SELECT,
        orderBy: { id: 'asc' },
        take: SWEEP_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const targets = await this.targetsOf(rows.map((row) => row.user));
      const holidays = await this.holidayWorkOf(
        rows,
        addDays(today, -SWEEP_DAYS_BACK),
        today,
      );
      for (const row of rows) {
        const end = shiftEndAt(fromDbDate(row.day), row.user);
        // Not over yet, or checked in after the shift end and still in: check-out decides.
        if (now < end || (!row.checkOutAt && row.checkInAt >= end)) continue;
        try {
          const until = row.checkOutAt ?? end;
          const worked = workedMinutes(
            row.checkInAt,
            until,
            breaksUntil(row.breaks, until),
          );
          const holiday = holidays.get(row.id);
          if (holiday && compOffFinal(row, now)) {
            await this.writeCompOff(row, holiday, worked);
          }
          const target = targets.get(row.user.id) ?? 0;
          if (target <= 0) continue;
          if (await this.writeShortfall(row, target, worked)) raised += 1;
        } catch (error) {
          this.logger.error(
            `Could not sweep the shortfall of ${row.id}: ${errorName(error)}`,
          );
        }
      }
      cursor = rows[rows.length - 1]?.id;
      if (rows.length < SWEEP_BATCH || !cursor) break;
    }
    return raised;
  }

  /**
   * Credits comp-off for a day just checked out (T-2190, D-22190) when it falls on a holiday for the person (one for
   * everyone or for their department). Never fails the check-out: an error is logged.
   */
  private async creditCompOffOf(dayId: string, now: Date): Promise<void> {
    try {
      const day = await this.prisma.attendanceDay.findFirst({
        where: { id: dayId },
        select: SHORTFALL_DAY_SELECT,
      });
      if (!day || day.compOffCredit) return;
      const holiday = (
        await this.holidayWorkOf(
          [day],
          fromDbDate(day.day),
          fromDbDate(day.day),
        )
      ).get(day.id);
      if (!holiday) return;
      await this.writeCompOff(
        day,
        holiday,
        workedMinutes(day.checkInAt, day.checkOutAt ?? now, day.breaks),
      );
    } catch (error) {
      this.logger.error(
        `Could not credit comp-off for ${dayId}: ${errorName(error)}`,
      );
    }
  }

  /**
   * Credits comp-off for the days an attendance import just wrote (T-2318, D-22318): a day with a check-out on a
   * holiday of the person's department earns one credit through `writeCompOff`, like a live check-out. So does a past day
   * left open that the import gave its check-out (T-2190b, D-22190b). An imported day
   * is final (an import never sets `checkOutBySignOut`) and is credited at any age. A day with no check-out earns none.
   * Never fails the import: an error is logged. Returns how many credits were written.
   */
  async creditImportedCompOff(
    days: readonly { userId: string; day: string }[],
  ): Promise<number> {
    if (days.length === 0) return 0;
    try {
      const wanted = new Set(days.map((d) => `${d.userId}|${d.day}`));
      const rows = (
        await this.prisma.attendanceDay.findMany({
          where: {
            userId: { in: [...new Set(days.map((d) => d.userId))] },
            day: {
              in: [...new Set(days.map((d) => d.day))].map((d) => toDbDate(d)),
            },
            importedById: { not: null },
            checkOutAt: { not: null },
          },
          select: SHORTFALL_DAY_SELECT,
        })
      ).filter((r) => wanted.has(`${r.user.id}|${fromDbDate(r.day)}`));
      if (rows.length === 0) return 0;
      const dates = rows.map((r) => fromDbDate(r.day)).sort();
      const holidays = await this.holidayWorkOf(
        rows,
        dates[0] as string,
        dates[dates.length - 1] as string,
      );
      let credited = 0;
      for (const row of rows) {
        const holiday = holidays.get(row.id);
        if (!holiday) continue;
        const worked = workedMinutes(row.checkInAt, row.checkOutAt, row.breaks);
        // One day that cannot be credited never costs the others theirs.
        try {
          if (await this.writeCompOff(row, holiday, worked)) credited += 1;
        } catch (error) {
          this.logger.error(
            `Could not credit comp-off for imported day ${row.id}: ${errorName(error)}`,
          );
        }
      }
      return credited;
    } catch (error) {
      this.logger.error(
        `Could not credit comp-off for imported days: ${errorName(error)}`,
      );
      return 0;
    }
  }

  /**
   * The holiday's name of each of `days` (with no comp-off credit yet) that falls on a holiday for its person, from `from`
   * to `to`: one read of the holidays per agency. Each person's department narrows the holidays (`dayRulesFor`).
   */
  private async holidayWorkOf(
    days: readonly ShortfallDay[],
    from: string,
    to: string,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const open = days.filter((d) => !d.compOffCredit);
    const agencies = [...new Set(open.map((d) => d.user.agencyId))];
    for (const agencyId of agencies) {
      const rules = await this.policy.agencyRules(agencyId, from, to);
      if (rules.holidays.size === 0) continue;
      for (const day of open) {
        if (day.user.agencyId !== agencyId) continue;
        const name = dayRulesFor(rules, day.user).holidays.get(
          fromDbDate(day.day),
        );
        if (name) out.set(day.id, name);
      }
    }
    return out;
  }

  /**
   * Writes the day's comp-off credit (T-2190, D-22190): 2 half days for a full day worked, 1 under the person's half-day
   * threshold, none without worked time. Once per day: the unique `attendanceDayId` makes a second check-out, a sweep
   * tick or a second API instance a no-op. False when nothing was written.
   */
  private async writeCompOff(
    day: ShortfallDay,
    holidayName: string,
    worked: number | null,
  ): Promise<boolean> {
    if (worked === null || worked <= 0) return false;
    const rules = await this.rules.rulesOf(day.user.agencyId, day.user.id);
    const halfDays = compOffHalfDays(
      worked,
      halfDayThreshold(rules.halfDayThresholdMinutes.value, day.user),
    );
    if (halfDays === 0) return false;
    const { count } = await this.prisma.compOffCredit.createMany({
      data: [
        {
          agencyId: day.user.agencyId,
          userId: day.user.id,
          attendanceDayId: day.id,
          day: day.day,
          holidayName,
          workedMinutes: worked,
          halfDays,
        },
      ],
      skipDuplicates: true,
    });
    return count > 0;
  }

  /**
   * Writes the PENDING shortfall when `worked` is under `target`, then tells the manager. False when nothing was
   * raised: on target, or the day already has one (the unique index, so check-out and the sweep never both raise).
   */
  private async writeShortfall(
    day: ShortfallDay,
    target: number,
    worked: number | null,
  ): Promise<boolean> {
    if (worked === null || worked >= target) return false;
    try {
      await this.prisma.attendanceShortfall.create({
        data: {
          attendanceDayId: day.id,
          targetMinutes: target,
          shortMinutes: target - worked,
        },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
    await this.tellManager(day, target - worked);
    return true;
  }

  /**
   * Tells the person's assigned manager (`reportsToId`) that a shortfall waits for their decision (ORG-060, D-1799).
   * None for the Owner (no manager) or an archived manager. A failure is logged and never undoes the shortfall.
   */
  private async tellManager(
    day: ShortfallDay,
    shortMinutes: number,
  ): Promise<void> {
    const manager = day.user.reportsTo;
    if (!manager || manager.archivedAt) return;
    try {
      await createNotifications(this.prisma, [
        {
          userId: manager.id,
          kind: 'SHORTFALL_RAISED',
          message: shortfallRaisedMessage(
            day.user.name,
            fromDbDate(day.day),
            shortMinutes,
          ),
        },
      ]);
    } catch (error) {
      this.logger.error(
        `Could not tell the manager of a shortfall: ${errorName(error)}`,
      );
    }
  }

  /**
   * Starts a break on the caller's open check-in (T-798, F-054, D-132). 409 when they are not checked
   * in, or already on a break (a racing second click hits the partial unique index).
   */
  async startBreak(
    caller: Caller,
    now = new Date(),
    category: BreakCategory = 'BREAK',
  ): Promise<TodayAttendanceResponse> {
    const open = await this.openDayOf(caller, now);
    if (!open) {
      throw new ConflictException('Check in before you start a break.');
    }
    try {
      await this.prisma.attendanceBreak.create({
        data: { attendanceDayId: open.id, startedAt: now, category },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_ON_BREAK);
      throw error;
    }
    return this.today(caller, now);
  }

  /**
   * Starts an automatic break after the browser saw no input since `idleSince` (T-818, D-156).
   * The break starts at that time, held by `idleBreakStart`. Same 409s as `startBreak`; the web
   * ends it with `endBreak` at the next input.
   */
  async startIdleBreak(
    caller: Caller,
    idleSince: Date,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const open = await this.openDayOf(caller, now);
    if (!open) {
      throw new ConflictException('Check in before you start a break.');
    }
    const lastBreak = await this.prisma.attendanceBreak.findFirst({
      where: { attendanceDayId: open.id, endedAt: { not: null } },
      orderBy: { endedAt: 'desc' },
      select: { endedAt: true },
    });
    const floors = [
      open.checkInAt,
      ...(lastBreak?.endedAt ? [lastBreak.endedAt] : []),
    ];
    try {
      await this.prisma.attendanceBreak.create({
        data: {
          attendanceDayId: open.id,
          startedAt: idleBreakStart(idleSince, floors, now),
          auto: true,
        },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_ON_BREAK);
      throw error;
    }
    return this.today(caller, now);
  }

  /** Ends the caller's open break. 409 when they are not on one. */
  async endBreak(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const open = await this.openDayOf(caller, now);
    const { count } = open
      ? await this.prisma.attendanceBreak.updateMany({
          where: { attendanceDayId: open.id, endedAt: null },
          data: { endedAt: now },
        })
      : { count: 0 };
    if (count === 0) throw new ConflictException('You are not on a break.');
    return this.today(caller, now);
  }

  /**
   * The caller's check-in for the current business day when it is still open. Presence reads the
   * same row, so a break always belongs to the day the person is at work.
   */
  private async openDayOf(caller: Caller, now: Date) {
    const shift = await this.shiftOf(caller);
    return this.prisma.attendanceDay.findFirst({
      where: {
        ...rowWhere(caller.id, attendanceDay(shift, now), false),
        checkOutAt: null,
      },
      select: { id: true, checkInAt: true },
    });
  }

  /** Attendance days in the caller's scope (`attendanceScope`), newest first. */
  async list(
    caller: Caller,
    query: ListAttendanceQuery,
    now = new Date(),
  ): Promise<AttendancePage> {
    const filters: Prisma.AttendanceDayWhereInput[] = [attendanceScope(caller)];
    if (query.userId) filters.push({ userId: query.userId });
    if (query.from) filters.push({ day: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ day: { lte: toDbDate(query.to) } });
    if (query.q) {
      filters.push({
        user: { name: { contains: query.q, mode: 'insensitive' } },
      });
    }
    const where: Prisma.AttendanceDayWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.attendanceDay.findMany({
        where,
        select: {
          ...RECORD_SELECT,
          user: { select: { ...PERSON_SELECT, ...POLICY_SUBJECT_SELECT } },
        },
        orderBy: [{ day: 'desc' }, { checkInAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.attendanceDay.count({ where }),
    ]);
    const rules = await this.rules.rulesFor(
      caller.agencyId,
      uniqueById(rows.map((row) => row.user)),
    );
    return {
      items: rows.map(({ user, ...row }): AttendanceResponse => ({
        ...toRecord(row, now, allowancesOf(rules.get(user.id))),
        person: { id: user.id, name: user.name, role: user.role },
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Everyone active in the caller's scope (`attendancePeopleScope`) on one day, by name: their
   * shift, that day's row and whether approved leave covers it. Without `date` it is each person's own
   * business day (`attendanceDay`), as in the directory and on the Live board (T-2507).
   */
  async team(
    caller: Caller,
    query: TeamAttendanceQuery,
    now = new Date(),
  ): Promise<TeamAttendancePage> {
    const asked = query.date ? toDbDate(query.date) : null;
    const [first, last] = asked ? [asked, asked] : openDays(now);
    const filters: Prisma.UserWhereInput[] = [
      attendancePeopleScope(caller),
      { archivedAt: null },
    ];
    if (query.q) {
      filters.push({ name: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.UserWhereInput = { AND: filters };
    const [people, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          ...PERSON_SELECT,
          ...SHIFT_SELECT,
          ...POLICY_SUBJECT_SELECT,
          // At most one row a day: (user, day) is unique.
          attendanceDays: {
            where: { day: { gte: first, lte: last } },
            select: {
              ...RECORD_SELECT,
              shortfall: { select: SHORTFALL_SELECT },
            },
          },
          leaveRequests: {
            where: {
              status: 'APPROVED',
              startDate: { lte: last },
              endDate: { gte: first },
            },
            select: LEAVE_COVER_SELECT,
          },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    const rules = await this.rules.rulesFor(caller.agencyId, people);
    return {
      items: people.map((person) => {
        const allowances = allowancesOf(rules.get(person.id));
        const date = asked ?? toDbDate(attendanceDay(person, now));
        const record =
          person.attendanceDays.find((d) => +d.day === +date) ?? null;
        const leave =
          person.leaveRequests.find(
            (l) => l.startDate <= date && l.endDate >= date,
          ) ?? null;
        return {
          person: { id: person.id, name: person.name, role: person.role },
          ...shiftTimes(person),
          status: attendanceStatus(record, onFullLeave(leave, date)),
          leaveHalf: leave !== null && isHalfOn(leave, date),
          record: record ? toRecord(record, now, allowances) : null,
          shortfall: record?.shortfall
            ? toShortfallResponse(caller, record.shortfall)
            : null,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * One person's calendar month (D-035): their check-in rows and approved leave overlapping the
   * month, folded per day with totals from the same rows. 404 when the person isn't in the
   * caller's scope (or is archived). `userId` defaults to the caller.
   */
  async month(
    caller: Caller,
    query: MonthAttendanceQuery,
    now = new Date(),
  ): Promise<AttendanceMonthResponse> {
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [
          attendancePeopleScope(caller),
          { archivedAt: null },
          { id: query.userId ?? caller.id },
        ],
      },
      select: { ...PERSON_SELECT, ...SHIFT_SELECT, ...POLICY_SUBJECT_SELECT },
    });
    if (!person) throw new NotFoundException('This person was not found.');
    const range = monthRange(query.month);
    const first = toDbDate(range.first);
    const last = toDbDate(range.last);
    const [records, leaves] = await this.prisma.$transaction([
      this.prisma.attendanceDay.findMany({
        where: { userId: person.id, day: { gte: first, lte: last } },
        select: {
          day: true,
          checkInAt: true,
          checkOutAt: true,
          checkOutBySignOut: true,
          lateMinutes: true,
          breaks: { select: MONTH_BREAK_SELECT },
          shortfall: { select: { status: true } },
          compOffCredit: { select: { halfDays: true } },
        },
        orderBy: { day: 'asc' },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          userId: person.id,
          status: 'APPROVED',
          startDate: { lte: last },
          endDate: { gte: first },
        },
        select: {
          startDate: true,
          endDate: true,
          startHalf: true,
          endHalf: true,
        },
        take: 40,
      }),
    ]);
    // The person's weekly offs (T-2331a), holidays (for everyone or their department) and half-day threshold (T-2190, D-22190).
    const [rules, personRules] = await Promise.all([
      this.policy.rules(caller.agencyId, range.first, range.last, person),
      this.rules.rulesOf(caller.agencyId, person.id),
    ]);
    const { days, summary } = foldMonth(
      range,
      records.map(({ shortfall, compOffCredit, ...r }) => ({
        ...r,
        shortfallStatus: shortfall?.status ?? null,
        compOffHalfDays: compOffCredit?.halfDays ?? 0,
      })),
      leaves,
      indiaDay(now),
      rules,
      halfDayThreshold(personRules.halfDayThresholdMinutes.value, person),
    );
    return {
      month: query.month,
      person: { id: person.id, name: person.name, role: person.role },
      days,
      summary,
    };
  }

  /** Each person's active-hours target (T-2149), read once per agency for a batch of the sweep. */
  private async targetsOf(
    people: ReadonlyArray<ShortfallDay['user']>,
  ): Promise<Map<string, number>> {
    const byAgency = new Map<string, ShortfallDay['user'][]>();
    for (const person of uniqueById(people)) {
      const list = byAgency.get(person.agencyId) ?? [];
      list.push(person);
      byAgency.set(person.agencyId, list);
    }
    const out = new Map<string, number>();
    for (const [agencyId, list] of byAgency) {
      const rules = await this.rules.rulesFor(agencyId, list);
      for (const [id, r] of rules)
        out.set(id, r.activeHoursTargetMinutes.value);
    }
    return out;
  }

  /** The caller's shift from their row (the session user doesn't carry it). */
  private async shiftOf(caller: Pick<Caller, 'id'>) {
    const user = await this.prisma.user.findFirst({
      where: { id: caller.id, archivedAt: null },
      select: SHIFT_SELECT,
    });
    if (!user) throw new NotFoundException('This person was not found.');
    return user;
  }
}
