import {
  BadRequestException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ATTENDANCE_EXPORT_MAX_PEOPLE,
  ATTENDANCE_STATUS_LABEL,
  BREAK_CATEGORIES,
  BREAK_CATEGORY_LABEL,
  ROLE_LABEL,
  attendanceExportFileName,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { formatShiftTime, kolkataMinuteOfDay } from '../auth/shift.js';
import { attendancePeopleScope } from '../common/data-scope.js';
import { attendanceDay, openDays } from './attendance-day.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { dayRulesFor } from '../leave-policy/working-days.js';
import { halfDayThreshold } from './half-day.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvField } from '../reports/report-csv.js';
import {
  foldMonth,
  monthRange,
  type MonthDay,
  type MonthLeave,
  type MonthRange,
  type MonthRecord,
} from './attendance-month.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Cell = string | number | null;

/** Lets Excel read UTF-8 names correctly (as the report exports do). */
const BOM = '﻿';

const BREAK_HEADERS = BREAK_CATEGORIES.map(
  (c) => `${BREAK_CATEGORY_LABEL[c]} (minutes)`,
);

const DAY_HEADERS = [
  'Name',
  'Email',
  'Role',
  'Date',
  'Shift',
  'Status',
  'Check in',
  'Check out',
  'Late (minutes)',
  'Logged in (minutes)',
  'Worked (minutes)',
  ...BREAK_HEADERS,
  'Leave',
  'Holiday',
];

const MONTH_HEADERS = [
  'Name',
  'Email',
  'Role',
  'Month',
  'Days present',
  'Days late',
  'Days on leave',
  'Open days',
  'Half days (shortfall)',
  'Logged in (minutes)',
  'Worked (minutes)',
  ...BREAK_HEADERS,
  'Half days (short day)',
  'Half days (total)',
  'Comp-off earned (days)',
];

const PERSON_EXPORT_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  shiftStartMinute: true,
  shiftEndMinute: true,
  department: true,
  employeeType: true,
} satisfies Prisma.UserSelect;

type ExportPerson = Prisma.UserGetPayload<{
  select: typeof PERSON_EXPORT_SELECT;
}>;

export interface AttendanceCsv {
  fileName: string;
  csv: string;
}

/** `2026-11-18 09:42` in India time, for a check-in or check-out instant. */
function indiaDateTime(iso: string | null): string | null {
  if (iso === null) return null;
  const at = new Date(iso);
  return `${indiaDay(at)} ${formatShiftTime(kolkataMinuteOfDay(at))}`;
}

function shiftText(person: ExportPerson): string | null {
  const { shiftStartMinute: start, shiftEndMinute: end } = person;
  if (start === null || end === null) return null;
  return `${formatShiftTime(start)}-${formatShiftTime(end)}`;
}

function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers, ...rows].map((cells) =>
    cells.map((cell) => csvField(cell)).join(','),
  );
  return BOM + lines.join('\r\n') + '\r\n';
}

/**
 * The daily and monthly attendance CSV (T-2043, NEW-014, ORG-059, D-2162). Owner and Manager (`ATTENDANCE_EXPORT_ROLES`),
 * for the active people their attendance scope covers (`attendancePeopleScope`), by name. Every figure comes from
 * `foldMonth`, the same fold the month view uses, so the file and the screen agree.
 */
@Injectable()
export class AttendanceExportService {
  private readonly logger = new Logger(AttendanceExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: LeavePolicyService,
    private readonly attendanceRules: AttendanceRulesService,
  ) {}

  /** One row per person on `date`, or without it on each person's own business day (`attendanceDay`, as the team board shows, T-2507): times, status, logged-in and worked minutes, breaks per category. */
  async day(
    caller: Caller,
    date: string | undefined,
    now = new Date(),
  ): Promise<AttendanceCsv> {
    const days = date ? [date] : openDays(now).map((d) => fromDbDate(d));
    const range: MonthRange = {
      first: days[0],
      last: days[days.length - 1],
      days,
    };
    const folded = await this.fold(caller, range, now);
    const rows = folded.map(({ person, days }): Cell[] => {
      const own = date ?? attendanceDay(person, now);
      const d = days.find((day) => day.day === own) as MonthDay;
      return [
        person.name,
        person.email,
        ROLE_LABEL[person.role],
        d.day,
        shiftText(person),
        ATTENDANCE_STATUS_LABEL[d.status],
        indiaDateTime(d.checkInAt),
        indiaDateTime(d.checkOutAt),
        d.lateMinutes,
        d.loggedInMinutes,
        d.workedMinutes,
        ...BREAK_CATEGORIES.map((c) => d.breakMinutes[c]),
        d.leaveHalf ? 'Half day' : d.onLeave ? 'Full day' : null,
        d.holiday,
      ];
    });
    const name = date ?? indiaDay(now);
    this.logger.log(`Attendance day export ${name} by ${caller.id}`);
    return {
      fileName: attendanceExportFileName(name),
      csv: toCsv(DAY_HEADERS, rows),
    };
  }

  /** One row of the month's totals per person. */
  async month(
    caller: Caller,
    month: string,
    now = new Date(),
  ): Promise<AttendanceCsv> {
    const folded = await this.fold(caller, monthRange(month), now);
    const rows = folded.map(({ person, summary: s }): Cell[] => [
      person.name,
      person.email,
      ROLE_LABEL[person.role],
      month,
      s.daysPresent,
      s.daysLate,
      s.daysOnLeave,
      s.openDays,
      s.shortfallHalfDays,
      s.loggedInMinutes,
      s.workedMinutes,
      ...BREAK_CATEGORIES.map((c) => s.breakMinutes[c]),
      s.shortDayHalfDays,
      s.halfDays,
      s.compOffDays,
    ]);
    this.logger.log(`Attendance month export ${month} by ${caller.id}`);
    return {
      fileName: attendanceExportFileName(month),
      csv: toCsv(MONTH_HEADERS, rows),
    };
  }

  /** The people in scope with their days in `range`, folded. 400 past `ATTENDANCE_EXPORT_MAX_PEOPLE`. */
  private async fold(caller: Caller, range: MonthRange, now: Date) {
    const people = await this.prisma.user.findMany({
      where: { AND: [attendancePeopleScope(caller), { archivedAt: null }] },
      select: PERSON_EXPORT_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: ATTENDANCE_EXPORT_MAX_PEOPLE + 1,
    });
    if (people.length > ATTENDANCE_EXPORT_MAX_PEOPLE) {
      throw new BadRequestException(
        `An attendance export holds at most ${ATTENDANCE_EXPORT_MAX_PEOPLE} people, and more are in your scope.`,
      );
    }
    const ids = people.map((p) => p.id);
    const first = toDbDate(range.first);
    const last = toDbDate(range.last);
    const leaveCap = ids.length * range.days.length;
    // Bounded: one row per person per day (unique), and approved leaves are read up to one per person per day, and a read past that fails loudly instead of cutting a person short.
    const [records, leaves] = await this.prisma.$transaction([
      this.prisma.attendanceDay.findMany({
        where: { userId: { in: ids }, day: { gte: first, lte: last } },
        select: {
          userId: true,
          day: true,
          checkInAt: true,
          checkOutAt: true,
          lateMinutes: true,
          breaks: {
            select: {
              startedAt: true,
              endedAt: true,
              category: true,
              signedOut: true,
            },
          },
          shortfall: { select: { status: true } },
          compOffCredit: { select: { halfDays: true } },
        },
        orderBy: [{ userId: 'asc' }, { day: 'asc' }],
        take: ids.length * range.days.length,
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          userId: { in: ids },
          status: 'APPROVED',
          startDate: { lte: last },
          endDate: { gte: first },
        },
        select: {
          userId: true,
          startDate: true,
          endDate: true,
          startHalf: true,
          endHalf: true,
        },
        orderBy: [{ userId: 'asc' }, { startDate: 'asc' }],
        take: leaveCap + 1,
      }),
    ]);
    if (leaves.length > leaveCap) {
      this.logger.error(
        `Attendance export for ${caller.id} has more approved leaves than ${leaveCap} (one per person per day)`,
      );
      throw new UnprocessableEntityException(
        'Too many approved leaves overlap in this range to export it. Ask support to check the leave records.',
      );
    }
    // Each person's weekly offs (T-2331a), holidays (for everyone or their department) and half-day threshold (T-2190, D-22190).
    const [rules, personRules] = await Promise.all([
      this.policy.agencyRules(caller.agencyId, range.first, range.last),
      this.attendanceRules.rulesFor(caller.agencyId, people),
    ]);
    const recordsBy = new Map<string, MonthRecord[]>();
    for (const { userId, shortfall, compOffCredit, ...r } of records) {
      const list = recordsBy.get(userId) ?? [];
      list.push({
        ...r,
        shortfallStatus: shortfall?.status ?? null,
        compOffHalfDays: compOffCredit?.halfDays ?? 0,
      });
      recordsBy.set(userId, list);
    }
    const leavesBy = new Map<string, MonthLeave[]>();
    for (const { userId, ...l } of leaves) {
      const list = leavesBy.get(userId) ?? [];
      list.push(l);
      leavesBy.set(userId, list);
    }
    const today = indiaDay(now);
    return people.map((person) => ({
      person,
      ...foldMonth(
        range,
        recordsBy.get(person.id) ?? [],
        leavesBy.get(person.id) ?? [],
        today,
        dayRulesFor(rules, person),
        halfDayThreshold(
          personRules.get(person.id)?.halfDayThresholdMinutes.value ?? 0,
          person,
        ),
      ),
    }));
  }
}
