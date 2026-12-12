import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SAVED_BUILDER_REPORTS_MAX,
  periodRange,
  type BuilderDataset,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { savedBuilderReportScope } from '../common/data-scope.js';
import { indiaDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BuilderQuery } from '../reports/dto/builder.query.js';
import type { BuilderResponse } from '../reports/dto/builder.response.js';
import { builderFilterValue } from '../reports/report-builder.js';
import { ReportBuilderService } from '../reports/report-builder.service.js';
import type {
  CreateSavedBuilderReportDto,
  ListSavedBuilderReportsQuery,
  RunSavedBuilderReportQuery,
  SavedBuilderReportPage,
  SavedBuilderReportResponse,
} from './dto/saved-builder-report.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

export const NO_SAVED_BUILDER_REPORT = 'This saved report was not found.';
export const SAVED_BUILDER_REPORT_EXISTS =
  'You already saved a report with this name.';
export const SAVED_BUILDER_REPORT_FULL = `You can keep at most ${SAVED_BUILDER_REPORTS_MAX} saved reports. Delete one first.`;

const SELECT = {
  id: true,
  dataset: true,
  name: true,
  columns: true,
  q: true,
  filter: true,
  period: true,
  createdAt: true,
} satisfies Prisma.SavedBuilderReportSelect;

type Row = Prisma.SavedBuilderReportGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row): SavedBuilderReportResponse {
  return {
    ...row,
    // Written only from a checked `BuilderDataset` (`create`).
    dataset: row.dataset as BuilderDataset,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Saved custom report builder definitions (T-2300, D-22300): a person's own dataset, columns, search, filter and relative
 * period, kept so they can run it again or schedule it as a CSV mail. Private: every read and write is bound to the caller
 * (`savedBuilderReportScope`), the Owner's included. A saved row holds no data, so a re-run always reads the caller's
 * current data scope and columns through `ReportBuilderService`. Deleting archives the row.
 */
@Injectable()
export class SavedBuilderReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly builder: ReportBuilderService,
  ) {}

  async list(
    user: Caller,
    query: ListSavedBuilderReportsQuery,
  ): Promise<SavedBuilderReportPage> {
    const where: Prisma.SavedBuilderReportWhereInput = {
      AND: [
        savedBuilderReportScope(user),
        { archivedAt: null },
        ...(query.dataset ? [{ dataset: query.dataset }] : []),
        ...(query.q
          ? [{ name: { contains: query.q, mode: 'insensitive' as const } }]
          : []),
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.savedBuilderReport.findMany({
        where,
        select: SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.savedBuilderReport.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    user: Caller,
    dto: CreateSavedBuilderReportDto,
  ): Promise<SavedBuilderReportResponse> {
    // 400 for a column outside the dataset or the caller's role, and for a filter the dataset does not have.
    await this.builder.columns(user, dto.dataset, dto.columns);
    const filter = builderFilterValue(dto.dataset, dto.filter ?? undefined);
    const mine: Prisma.SavedBuilderReportWhereInput = {
      AND: [savedBuilderReportScope(user), { archivedAt: null }],
    };
    // Name check, cap count and write run under one lock per owner, so two saves at once cannot both pass the 409
    // and the cap (there is no unique index to catch the second one).
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saved-builder-report:${user.agencyId}:${user.id}`}))`;
      const [same, count] = await Promise.all([
        tx.savedBuilderReport.findFirst({
          where: {
            AND: [mine, { name: { equals: dto.name, mode: 'insensitive' } }],
          },
          select: { id: true },
        }),
        tx.savedBuilderReport.count({ where: mine }),
      ]);
      if (same) throw new ConflictException(SAVED_BUILDER_REPORT_EXISTS);
      if (count >= SAVED_BUILDER_REPORTS_MAX) {
        throw new ConflictException(SAVED_BUILDER_REPORT_FULL);
      }
      return tx.savedBuilderReport.create({
        data: {
          agencyId: user.agencyId,
          ownerId: user.id,
          dataset: dto.dataset,
          name: dto.name,
          columns: dto.columns,
          q: dto.q ?? null,
          filter: filter ?? null,
          period: dto.period ?? null,
        },
        select: SELECT,
      });
    });
    return toResponse(created);
  }

  /** One of the caller's live saved reports, or 404. */
  async find(user: Caller, id: string): Promise<SavedBuilderReportResponse> {
    const row = await this.prisma.savedBuilderReport.findFirst({
      where: {
        AND: [{ id }, savedBuilderReportScope(user), { archivedAt: null }],
      },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NO_SAVED_BUILDER_REPORT);
    return toResponse(row);
  }

  /** Runs the saved definition again as the caller: one page, on the dates its period gives today. */
  async run(
    user: Caller,
    id: string,
    query: RunSavedBuilderReportQuery,
    now = new Date(),
  ): Promise<BuilderResponse> {
    const saved = await this.find(user, id);
    const dates = saved.period
      ? periodRange(saved.period, indiaDay(now))
      : { from: undefined, to: undefined };
    const run: BuilderQuery = {
      columns: saved.columns,
      from: dates.from,
      to: dates.to,
      q: saved.q ?? undefined,
      filter: saved.filter ?? undefined,
      page: query.page,
      pageSize: query.pageSize,
    };
    return this.builder.preview(user, saved.dataset, run, now);
  }

  /** Deletes the report from the person's list. The row stays, archived, and so do the schedules that run it. 404 for anyone else's. */
  async remove(user: Caller, id: string, now = new Date()): Promise<void> {
    const count = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.savedBuilderReport.updateMany({
        where: {
          AND: [{ id }, savedBuilderReportScope(user), { archivedAt: null }],
        },
        data: { archivedAt: now },
      });
      // Its schedules would fail with SAVED_REPORT_GONE at every due time, so they go with it.
      if (count > 0) {
        await tx.scheduledReport.updateMany({
          where: { builderReportId: id, archivedAt: null },
          data: { archivedAt: now },
        });
      }
      return count;
    });
    if (count === 0) throw new NotFoundException(NO_SAVED_BUILDER_REPORT);
  }
}
