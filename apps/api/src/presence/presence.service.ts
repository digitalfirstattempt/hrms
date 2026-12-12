import { Injectable, Logger } from '@nestjs/common';
import { isAttendanceLead, type PresenceStatus } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { attendanceDay } from '../attendance/attendance-day.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { attendancePeopleScope } from '../common/data-scope.js';
import { addDays, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PresencePage } from './dto/presence.response.js';
import type { PresenceQuery } from './dto/presence.query.js';
import { presenceStatus } from './presence.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** A person's activity is written at most this often, so a busy session is one write per half minute. */
export const ACTIVITY_WRITE_EVERY_MS = 30_000;

/**
 * What the status is derived from, per person: the shift (which business day is "today"), the last activity, and
 * yesterday's and today's check-in with its open break. Yesterday is read because an overnight shift after midnight
 * still belongs to the day it started.
 */
function selectFor(now: Date) {
  const today = indiaDay(now);
  return {
    department: true,
    employeeType: true,
    shiftStartMinute: true,
    shiftEndMinute: true,
    presence: { select: { lastActiveAt: true } },
    attendanceDays: {
      where: { day: { in: [toDbDate(addDays(today, -1)), toDbDate(today)] } },
      select: {
        day: true,
        checkOutAt: true,
        breaks: {
          where: { endedAt: null },
          select: { startedAt: true },
          take: 1,
        },
      },
    },
  } satisfies Prisma.UserSelect;
}

type PresenceRow = Prisma.UserGetPayload<{
  select: ReturnType<typeof selectFor>;
}>;

export interface PresenceInfo {
  status: PresenceStatus;
  lastActiveAt: Date | null;
  breakStartedAt: Date | null;
  /** The inactivity threshold this person's status was derived with (scoped attendance rule, T-2331). */
  idleMinutes: number;
}

function infoOf(
  row: PresenceRow,
  idleMinutes: number,
  now: Date,
): PresenceInfo {
  const day = toDbDate(attendanceDay(row, now));
  const record = row.attendanceDays.find(
    (d) => d.day.getTime() === day.getTime(),
  );
  const openBreak = record?.breaks[0] ?? null;
  const lastActiveAt = row.presence?.lastActiveAt ?? null;
  const openDay = record !== undefined && record.checkOutAt === null;
  return {
    status: presenceStatus({
      openDay,
      onBreak: openBreak !== null,
      lastActiveAt,
      idleMinutes,
      now,
    }),
    lastActiveAt,
    breakStartedAt: openDay ? (openBreak?.startedAt ?? null) : null,
    idleMinutes,
  };
}

/**
 * Presence (T-798, F-054, D-132): who is online, idle or on break right now. Not screen tracking: the facts are the
 * last signed-in request (`touch`, from `SessionGuard`), today's open check-in and an open break. The status is
 * derived on read with the Owner's `presence.idleMinutes`, never stored.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);
  /** Last write per person, so most requests cost no query. One API instance (like the login throttle). */
  private readonly lastWrite = new Map<string, number>();
  private lastSweepAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly rules: AttendanceRulesService,
  ) {}

  /**
   * Records that a signed-in person just did something. A failed write never fails the request that
   * triggered it: it is logged and tried again on their next request.
   */
  async touch(userId: string, now = new Date()): Promise<void> {
    const last = this.lastWrite.get(userId);
    if (last !== undefined && now.getTime() - last < ACTIVITY_WRITE_EVERY_MS) {
      return;
    }
    this.sweep(now.getTime());
    this.lastWrite.set(userId, now.getTime());
    try {
      await this.prisma.userPresence.upsert({
        where: { userId },
        create: { userId, lastActiveAt: now },
        update: { lastActiveAt: now },
        select: { id: true },
      });
    } catch (error) {
      this.lastWrite.delete(userId);
      this.logger.warn(
        `Could not record activity: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /**
   * Drops people whose last write is older than the write interval: they would be written again anyway, so
   * forgetting them changes nothing and keeps the map to the people active in the last interval. Runs at most
   * once per interval.
   */
  private sweep(nowMs: number): void {
    if (nowMs - this.lastSweepAt < ACTIVITY_WRITE_EVERY_MS) return;
    this.lastSweepAt = nowMs;
    for (const [id, at] of this.lastWrite) {
      if (nowMs - at >= ACTIVITY_WRITE_EVERY_MS) this.lastWrite.delete(id);
    }
  }

  /**
   * Presence of the people on one directory page, by user id. Only the Owner, Managers and Team Leads
   * get any, and only for people in their `attendancePeopleScope` (D-043): everyone else is not in
   * the map. One query for the whole page.
   */
  async statuses(
    caller: Caller,
    ids: readonly string[],
    now = new Date(),
  ): Promise<Map<string, PresenceInfo>> {
    const result = new Map<string, PresenceInfo>();
    if (ids.length === 0 || !isAttendanceLead(caller.role)) return result;
    const rows = await this.prisma.user.findMany({
      where: {
        AND: [
          { id: { in: [...ids] } },
          attendancePeopleScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, ...selectFor(now) },
    });
    const rules = await this.rules.rulesFor(caller.agencyId, rows);
    const agencyIdle = await this.settings.get(
      'presence.idleMinutes',
      caller.agencyId,
    );
    for (const { id, ...row } of rows) {
      result.set(
        id,
        infoOf(row, rules.get(id)?.idleMinutes.value ?? agencyIdle, now),
      );
    }
    return result;
  }

  /** `GET /attendance/presence`: the active people in the caller's scope, by name, with their status now. */
  async list(
    caller: Caller,
    query: PresenceQuery,
    now = new Date(),
  ): Promise<PresencePage> {
    const filters: Prisma.UserWhereInput[] = [
      attendancePeopleScope(caller),
      { archivedAt: null },
    ];
    if (query.q) {
      filters.push({ name: { contains: query.q, mode: 'insensitive' } });
    }
    const where: Prisma.UserWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: { ...PERSON_SELECT, ...selectFor(now) },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    // The agency threshold is the page's default; each person's own comes from their scoped rules (T-2331, D-22331).
    const [idleMinutes, rules] = await Promise.all([
      this.settings.get('presence.idleMinutes', caller.agencyId),
      this.rules.rulesFor(caller.agencyId, rows),
    ]);
    return {
      items: rows.map((row) => {
        const info = infoOf(
          row,
          rules.get(row.id)?.idleMinutes.value ?? idleMinutes,
          now,
        );
        return {
          person: { id: row.id, name: row.name, role: row.role },
          status: info.status,
          lastActiveAt: info.lastActiveAt?.toISOString() ?? null,
          breakStartedAt: info.breakStartedAt?.toISOString() ?? null,
          idleMinutes: info.idleMinutes,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
      idleMinutes,
    };
  }
}
