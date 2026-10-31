import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { formatShiftTime } from '../auth/shift.js';
import {
  attendancePeopleScope,
  attendanceScope,
} from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  attendanceDay,
  attendanceStatus,
  canCheckInNow,
  isHalfOn,
  lateMinutes,
  onFullLeave,
  workedMinutes,
} from './attendance-day.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { foldMonth, monthRange } from './attendance-month.js';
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

type Caller = Pick<SessionUser, 'id' | 'role'>;

const ALREADY_IN = 'You have already checked in today.';
const ALREADY_ON_BREAK = 'You are already on a break.';

/** The fields of `AttendanceRecord`. */
const RECORD_SELECT = {
  id: true,
  day: true,
  checkInAt: true,
  checkOutAt: true,
  lateMinutes: true,
} satisfies Prisma.AttendanceDaySelect;

type RecordRow = Prisma.AttendanceDayGetPayload<{
  select: typeof RECORD_SELECT;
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

function toRecord(row: RecordRow): AttendanceRecord {
  return {
    id: row.id,
    day: row.day.toISOString().slice(0, 10),
    checkInAt: row.checkInAt.toISOString(),
    checkOutAt: row.checkOutAt?.toISOString() ?? null,
    lateMinutes: row.lateMinutes,
    workedMinutes: workedMinutes(row.checkInAt, row.checkOutAt),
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

/** Approved leave covering `day`, for a relation filter on the person. */
function approvedLeaveOn(day: Date): Prisma.LeaveRequestWhereInput {
  return {
    status: 'APPROVED',
    startDate: { lte: day },
    endDate: { gte: day },
  };
}

/** What a leave must tell about the day it covers (T-760, D-078). */
const LEAVE_COVER_SELECT = {
  startDate: true,
  endDate: true,
  startHalf: true,
  endHalf: true,
} satisfies Prisma.LeaveRequestSelect;

/**
 * Attendance (T-402, D-033). A check-in is an explicit action (`POST /attendance/check-in`);
 * signing in never writes one. One row per person per business day.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: LeavePolicyService,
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
    );
  }

  /** One day's response: the leave check for `day` and the status from `record`. */
  private async dayView(
    caller: Caller,
    shift: Shift,
    day: string,
    record: RecordRow | null,
  ): Promise<TodayAttendanceResponse> {
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { AND: [{ userId: caller.id }, approvedLeaveOn(toDbDate(day))] },
      select: LEAVE_COVER_SELECT,
    });
    const date = toDbDate(day);
    const onBreak =
      record && !record.checkOutAt
        ? await this.prisma.attendanceBreak.findFirst({
            where: { attendanceDayId: record.id, endedAt: null },
            select: { startedAt: true },
          })
        : null;
    return {
      day,
      ...shiftTimes(shift),
      status: attendanceStatus(record, onFullLeave(leave, date)),
      leaveHalf: leave !== null && isHalfOn(leave, date),
      record: record ? toRecord(record) : null,
      breakStartedAt: onBreak?.startedAt.toISOString() ?? null,
    };
  }

  /**
   * Checks the caller in for today. 409 when they already did (a racing second click hits the
   * unique (user, day) index and gets the same sentence). The late mark comes from their shift.
   */
  async checkIn(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const shift = await this.shiftOf(caller);
    const date = toDbDate(attendanceDay(shift, now));
    const existing = await this.prisma.attendanceDay.findFirst({
      where: { userId: caller.id, day: date },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_IN);
    try {
      await this.prisma.attendanceDay.create({
        data: {
          userId: caller.id,
          day: date,
          checkInAt: now,
          lateMinutes: lateMinutes({ ...shift, role: caller.role }, now),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_IN);
      throw error;
    }
    return this.today(caller, now);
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
    // break ends with the day (T-798, D-TBD), in the same transaction.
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
    );
  }

  /**
   * Starts a break on the caller's open check-in (T-798, F-054, D-TBD). 409 when they are not checked
   * in, or already on a break (a racing second click hits the partial unique index).
   */
  async startBreak(
    caller: Caller,
    now = new Date(),
  ): Promise<TodayAttendanceResponse> {
    const open = await this.openDayOf(caller, now);
    if (!open) {
      throw new ConflictException('Check in before you start a break.');
    }
    try {
      await this.prisma.attendanceBreak.create({
        data: { attendanceDayId: open.id, startedAt: now },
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
      select: { id: true },
    });
  }

  /** Attendance days in the caller's scope (`attendanceScope`), newest first. */
  async list(
    caller: Caller,
    query: ListAttendanceQuery,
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
        select: { ...RECORD_SELECT, user: { select: PERSON_SELECT } },
        orderBy: [{ day: 'desc' }, { checkInAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.attendanceDay.count({ where }),
    ]);
    return {
      items: rows.map(({ user, ...row }): AttendanceResponse => ({
        ...toRecord(row),
        person: user,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Everyone active in the caller's scope (`attendancePeopleScope`) on one day, by name: their
   * shift, that day's row and whether approved leave covers it.
   */
  async team(
    caller: Caller,
    query: TeamAttendanceQuery,
    now = new Date(),
  ): Promise<TeamAttendancePage> {
    const date = toDbDate(query.date ?? indiaDay(now));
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
          // At most one of each: (user, day) is unique, and one approved leave is enough.
          attendanceDays: { where: { day: date }, select: RECORD_SELECT },
          leaveRequests: {
            where: approvedLeaveOn(date),
            select: LEAVE_COVER_SELECT,
            take: 1,
          },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      items: people.map((person) => {
        const record = person.attendanceDays[0] ?? null;
        const leave = person.leaveRequests[0] ?? null;
        return {
          person: { id: person.id, name: person.name, role: person.role },
          ...shiftTimes(person),
          status: attendanceStatus(record, onFullLeave(leave, date)),
          leaveHalf: leave !== null && isHalfOn(leave, date),
          record: record ? toRecord(record) : null,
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
      select: PERSON_SELECT,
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
          lateMinutes: true,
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
    const rules = await this.policy.rules(range.first, range.last);
    const { days, summary } = foldMonth(
      range,
      records,
      leaves,
      indiaDay(now),
      rules,
    );
    return { month: query.month, person, days, summary };
  }

  /** The caller's shift from their row (the session user doesn't carry it). */
  private async shiftOf(caller: Caller) {
    const user = await this.prisma.user.findFirst({
      where: { id: caller.id, archivedAt: null },
      select: SHIFT_SELECT,
    });
    if (!user) throw new NotFoundException('This person was not found.');
    return user;
  }
}
