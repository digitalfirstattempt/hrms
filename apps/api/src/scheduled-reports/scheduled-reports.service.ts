import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  REPORT_STATUS_FILTER,
  canOpenReport,
  canUseReportBuilder,
  isOwner,
  type BuilderDataset,
  type Role,
  reportRecipientRoles,
  type ReportKind,
} from '@fa/shared';
import { formatShiftTime, parseShiftTime } from '../auth/shift.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import {
  peopleScope,
  savedBuilderReportScope,
  scheduledReportScope,
} from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { builderRecipientRoles } from '../reports/builder-recipients.js';
import type {
  CreateScheduledReportDto,
  ScheduleRecipientsQuery,
} from './dto/create-scheduled-report.dto.js';
import type {
  ScheduleRecipientPage,
  ScheduledReportPage,
  ScheduledReportResponse,
} from './dto/scheduled-report.response.js';
import { staffRunError } from './run-error.js';
import { followingDue, latestDue } from './schedule-due.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** The people a report of `kind` may be mailed to, by role (`reportRecipientRoles`; T-1767, D-2172, T-2100). */
function recipientRoleFilter(kind: ReportKind): Prisma.UserWhereInput {
  const roles = reportRecipientRoles(kind);
  return roles ? { role: { in: [...roles] } } : {};
}

const NOT_FOUND = 'This schedule was not found.';

/** Live schedules one person may own, so the runner's work per tick stays bounded. */
export const MAX_SCHEDULES_PER_OWNER = 50;
const TOO_MANY = `You already have ${MAX_SCHEDULES_PER_OWNER} schedules. Delete one first.`;

const SELECT = {
  id: true,
  kind: true,
  builderReport: { select: { id: true, name: true, dataset: true } },
  statusFilter: true,
  frequency: true,
  weekday: true,
  dayOfMonth: true,
  sendMinute: true,
  paused: true,
  createdAt: true,
  owner: { select: PERSON_SELECT },
  recipients: {
    select: { user: { select: PERSON_SELECT } },
    orderBy: { user: { name: 'asc' } },
  },
  runs: {
    select: {
      dueAt: true,
      status: true,
      error: true,
      rowCount: true,
      recipientCount: true,
    },
    orderBy: { dueAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.ScheduledReportSelect;

type Row = Prisma.ScheduledReportGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row, now: Date): ScheduledReportResponse {
  const run = row.runs[0];
  return {
    id: row.id,
    owner: row.owner,
    kind: row.kind,
    builderReport: row.builderReport
      ? {
          id: row.builderReport.id,
          name: row.builderReport.name,
          // Written only from a checked `BuilderDataset` (`SavedBuilderReportsService.create`).
          dataset: row.builderReport.dataset as BuilderDataset,
        }
      : null,
    statusFilter: row.statusFilter,
    frequency: row.frequency,
    weekday: row.weekday,
    dayOfMonth: row.dayOfMonth,
    time: formatShiftTime(row.sendMinute),
    paused: row.paused,
    recipients: row.recipients.map((r) => r.user),
    nextDueAt: row.paused
      ? null
      : followingDue(row, latestDue(row, now)).toISOString(),
    lastRun: run
      ? {
          dueAt: run.dueAt.toISOString(),
          status: run.status,
          // Old runs may hold a relay's raw reason: only known sentences show as stored (T-2398a, D-22398aa).
          error: staffRunError(run.error),
          rowCount: run.rowCount,
          recipientCount: run.recipientCount,
        }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Saved report schedules (T-811, F-075). The Owner sees and changes every schedule, a Manager their
 * own (`scheduledReportScope`); the routes are Owner and Manager only. Sending is the runner's job
 * (`scheduled-report-runner.ts`), never a request's.
 */
@Injectable()
export class ScheduledReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    user: Caller,
    query: PaginationQuery,
    now = new Date(),
  ): Promise<ScheduledReportPage> {
    const where = { AND: [scheduledReportScope(user), { archivedAt: null }] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.scheduledReport.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.scheduledReport.count({ where }),
    ]);
    return {
      items: rows.map((row) => toResponse(row, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * One page of the people the caller may mail a report to. With `kind`, only the people that report may go to
   * (T-2100: the same rule as `assertRecipients`, so the picker never offers someone the save would refuse).
   */
  async recipientOptions(
    user: Caller,
    query: ScheduleRecipientsQuery,
  ): Promise<ScheduleRecipientPage> {
    const builderRoles = query.builderReportId
      ? await this.builderRoles(user, query.builderReportId)
      : null;
    const where: Prisma.UserWhereInput = {
      AND: [
        this.reach(user),
        { archivedAt: null },
        ...(builderRoles ? [{ role: { in: builderRoles } }] : []),
        ...(query.kind ? [recipientRoleFilter(query.kind)] : []),
        ...(query.q
          ? [{ name: { contains: query.q, mode: 'insensitive' as const } }]
          : []),
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PERSON_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async create(
    user: Caller,
    dto: CreateScheduledReportDto,
    now = new Date(),
  ): Promise<ScheduledReportResponse> {
    if ((dto.kind === undefined) === (dto.builderReportId === undefined)) {
      throw new BadRequestException(
        'Choose a report or one of your saved reports.',
      );
    }
    const statusFilter = dto.statusFilter ?? null;
    if (dto.builderReportId !== undefined) {
      return this.createBuilder(user, dto, dto.builderReportId, now);
    }
    const kind = dto.kind;
    if (kind === undefined || !canOpenReport(user.role, kind)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    if (statusFilter !== null) {
      const allowed = REPORT_STATUS_FILTER[kind];
      if (!allowed) {
        throw new BadRequestException('This report has no status filter.');
      }
      if (!allowed.values.includes(statusFilter)) {
        throw new BadRequestException(`Choose a valid ${allowed.noun}.`);
      }
    }
    await this.assertRecipients(
      user,
      dto.recipientIds,
      recipientRoleFilter(kind),
    );
    const weekly = dto.frequency === 'WEEKLY';
    const created = await this.insert(user, {
      agencyId: user.agencyId,
      ownerId: user.id,
      kind,
      statusFilter,
      frequency: dto.frequency,
      weekday: weekly ? (dto.weekday ?? null) : null,
      dayOfMonth: weekly ? null : (dto.dayOfMonth ?? null),
      sendMinute: parseShiftTime(dto.time),
      activeFrom: now,
      recipients: {
        create: dto.recipientIds.map((userId) => ({ userId })),
      },
    });
    return toResponse(created, now);
  }

  /**
   * A schedule of one of the caller's saved builder reports (T-2300, D-22300): the saved report must be the caller's own
   * and live (404 otherwise), the caller must still use the builder (403), and every recipient must hold a role that is
   * offered all its columns (`builderRecipientRoles`). The standard report's status filter does not apply.
   */
  private async createBuilder(
    user: Caller,
    dto: CreateScheduledReportDto,
    builderReportId: string,
    now: Date,
  ): Promise<ScheduledReportResponse> {
    if (!canUseReportBuilder(user.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    if (dto.statusFilter) {
      throw new BadRequestException('A saved report has its own filter.');
    }
    const roles = await this.builderRoles(user, builderReportId);
    await this.assertRecipients(user, dto.recipientIds, {
      role: { in: roles },
    });
    const weekly = dto.frequency === 'WEEKLY';
    const created = await this.insert(user, {
      agencyId: user.agencyId,
      ownerId: user.id,
      builderReportId,
      frequency: dto.frequency,
      weekday: weekly ? (dto.weekday ?? null) : null,
      dayOfMonth: weekly ? null : (dto.dayOfMonth ?? null),
      sendMinute: parseShiftTime(dto.time),
      activeFrom: now,
      recipients: {
        create: dto.recipientIds.map((userId) => ({ userId })),
      },
    });
    return toResponse(created, now);
  }

  /** Counts and writes under one advisory lock per owner, so two requests cannot pass the cap together. 409 at the cap. */
  private insert(
    user: Caller,
    data: Prisma.ScheduledReportUncheckedCreateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'scheduled-report:' + user.id}))`;
      const open = await tx.scheduledReport.count({
        where: { agencyId: user.agencyId, ownerId: user.id, archivedAt: null },
      });
      if (open >= MAX_SCHEDULES_PER_OWNER)
        throw new ConflictException(TOO_MANY);
      return tx.scheduledReport.create({ data, select: SELECT });
    });
  }

  /** The roles that may get the caller's saved report: 404 for one that is not theirs or is archived. */
  private async builderRoles(user: Caller, id: string): Promise<Role[]> {
    const saved = await this.prisma.savedBuilderReport.findFirst({
      where: {
        AND: [{ id }, savedBuilderReportScope(user), { archivedAt: null }],
      },
      select: { dataset: true, columns: true },
    });
    if (!saved) throw new NotFoundException('This saved report was not found.');
    return builderRecipientRoles(
      this.prisma,
      user.agencyId,
      saved.dataset as BuilderDataset,
      saved.columns,
    );
  }

  /** Stops the sending without losing the schedule. 409 when it is already paused. */
  async pause(
    user: Caller,
    id: string,
    now = new Date(),
  ): Promise<ScheduledReportResponse> {
    return this.change(
      user,
      id,
      { paused: false },
      { paused: true },
      'This schedule is already paused.',
      now,
    );
  }

  /**
   * Starts the sending again. Due times that passed while it was paused never send: it waits for
   * the next one (`activeFrom`). 409 when it is not paused.
   */
  async resume(
    user: Caller,
    id: string,
    now = new Date(),
  ): Promise<ScheduledReportResponse> {
    return this.change(
      user,
      id,
      { paused: true },
      { paused: false, activeFrom: now },
      'This schedule is not paused.',
      now,
    );
  }

  /** Deletes the schedule from the list. The row and its runs stay (archived). */
  async remove(
    user: Caller,
    id: string,
    now = new Date(),
  ): Promise<ScheduledReportResponse> {
    const { count } = await this.prisma.scheduledReport.updateMany({
      where: {
        AND: [{ id }, scheduledReportScope(user), { archivedAt: null }],
      },
      data: { archivedAt: now },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.read(user, id, now);
  }

  private async change(
    user: Caller,
    id: string,
    from: Prisma.ScheduledReportWhereInput,
    data: Prisma.ScheduledReportUpdateManyMutationInput,
    conflict: string,
    now: Date,
  ): Promise<ScheduledReportResponse> {
    const scope = [{ id }, scheduledReportScope(user), { archivedAt: null }];
    const { count } = await this.prisma.scheduledReport.updateMany({
      where: { AND: [...scope, from] },
      data,
    });
    if (count === 0) {
      const exists = await this.prisma.scheduledReport.count({
        where: { AND: scope },
      });
      throw exists === 0
        ? new NotFoundException(NOT_FOUND)
        : new ConflictException(conflict);
    }
    return this.read(user, id, now);
  }

  private async read(
    user: Caller,
    id: string,
    now: Date,
  ): Promise<ScheduledReportResponse> {
    const row = await this.prisma.scheduledReport.findFirst({
      where: { AND: [{ id }, scheduledReportScope(user)] },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, now);
  }

  /**
   * Who the caller may send a report to: the Owner anyone in their agency, a Manager themself and their chain
   * (`peopleScope`). Always `AND`ed with the archive filter; branching on the role keeps the Owner's
   * `{}` out of an `OR`.
   */
  private reach(user: Caller): Prisma.UserWhereInput {
    return isOwner(user.role) ? inAgency(user) : peopleScope(user);
  }

  /**
   * Every recipient is a live person within `reach`; for a client revenue report also one whose role opens it (T-1767,
   * D-2172: client rates never reach a TL or a Recruiter by email). Anyone else is a 400, not a leak of who exists.
   */
  private async assertRecipients(
    user: Caller,
    ids: string[],
    roleFilter: Prisma.UserWhereInput,
  ): Promise<void> {
    const found = await this.prisma.user.count({
      where: {
        AND: [
          { id: { in: ids } },
          { archivedAt: null },
          roleFilter,
          this.reach(user),
        ],
      },
    });
    if (found !== ids.length) {
      throw new BadRequestException(
        'Choose people you can send this report to. Archived people, people outside your team and, for a revenue report, people whose role cannot open it cannot get it.',
      );
    }
  }
}
