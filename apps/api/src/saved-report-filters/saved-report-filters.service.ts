import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  REPORT_COST_CENTRE_FILTER,
  REPORT_STATUS_FILTER,
  SAVED_FILTERS_PER_REPORT_MAX,
  SAVED_TAB_FIELDS,
  canOpenReport,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { savedReportFilterScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateSavedReportFilterDto,
  ListSavedReportFiltersQuery,
  SavedReportFilterPage,
  SavedReportFilterResponse,
} from './dto/saved-report-filter.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const NO_SAVED_FILTER = 'This saved filter was not found.';
export const SAVED_FILTER_EXISTS =
  'You already saved a filter with this name for this report.';
export const SAVED_FILTER_EMPTY = 'Set at least one filter before saving.';
export const SAVED_FILTER_FULL = `You can keep at most ${SAVED_FILTERS_PER_REPORT_MAX} saved filters per report. Delete one first.`;

const SELECT = {
  id: true,
  kind: true,
  tab: true,
  name: true,
  q: true,
  status: true,
  costCentre: true,
  period: true,
  people: true,
  createdAt: true,
} satisfies Prisma.SavedReportFilterSelect;

type Row = Prisma.SavedReportFilterGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row): SavedReportFilterResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Saved report filters (T-1909, D-1909): a person's own named search, status, cost centre, relative period and (for Compare) recruiters, for one standard report or
 * one of the dropouts, workload and compare tabs (T-1923, D-2031).
 * Private: every read and write is bound to the caller (`savedReportFilterScope`), the Owner's included. Deleting
 * archives the row.
 */
@Injectable()
export class SavedReportFiltersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    user: Caller,
    query: ListSavedReportFiltersQuery,
  ): Promise<SavedReportFilterPage> {
    const where: Prisma.SavedReportFilterWhereInput = {
      AND: [
        savedReportFilterScope(user),
        { archivedAt: null },
        ...(query.kind ? [{ kind: query.kind }] : []),
        // A tab's sets and a standard report's sets never mix, though both are stored under a report kind.
        ...(query.tab || query.kind ? [{ tab: query.tab ?? null }] : []),
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.savedReportFilter.findMany({
        where,
        select: SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.savedReportFilter.count({ where }),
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
    dto: CreateSavedReportFilterDto,
  ): Promise<SavedReportFilterResponse> {
    const tab = dto.tab ?? null;
    if (tab !== null && dto.kind !== undefined && dto.kind !== 'RECRUITER') {
      throw new BadRequestException('Choose a report.');
    }
    const kind = tab !== null ? 'RECRUITER' : dto.kind;
    if (kind === undefined) throw new BadRequestException('Choose a report.');
    if (!canOpenReport(user.role, kind)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const q = dto.q ?? null;
    const status = dto.status ?? null;
    const costCentre = dto.costCentre ?? null;
    const period = dto.period ?? null;
    const people = [...new Set(dto.people ?? [])];
    if (tab === null) {
      if (people.length > 0) {
        throw new BadRequestException('This report has no recruiters to save.');
      }
      if (status !== null) {
        const allowed = REPORT_STATUS_FILTER[kind];
        if (!allowed) {
          throw new BadRequestException('This report has no status filter.');
        }
        if (!allowed.values.includes(status)) {
          throw new BadRequestException(`Choose a valid ${allowed.noun}.`);
        }
      }
      if (costCentre !== null && !REPORT_COST_CENTRE_FILTER.includes(kind)) {
        throw new BadRequestException('This report has no cost centre filter.');
      }
    } else {
      const takes = SAVED_TAB_FIELDS[tab];
      if (status !== null || costCentre !== null) {
        throw new BadRequestException('This report has no such filter.');
      }
      if (q !== null && !takes.q) {
        throw new BadRequestException('This report has no search to save.');
      }
      if (people.length > 0 && !takes.people) {
        throw new BadRequestException('This report has no recruiters to save.');
      }
      if (period !== null && !takes.periods.includes(period)) {
        throw new BadRequestException('This report cannot save that period.');
      }
    }
    if (
      q === null &&
      status === null &&
      costCentre === null &&
      period === null &&
      people.length === 0
    ) {
      throw new BadRequestException(SAVED_FILTER_EMPTY);
    }
    const mine: Prisma.SavedReportFilterWhereInput = {
      AND: [
        savedReportFilterScope(user),
        { archivedAt: null },
        { kind },
        { tab },
      ],
    };
    // Name check, cap count and write run under one lock per owner and report, so two saves at once cannot both pass
    // the 409 and the cap (there is no unique index to catch the second one).
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saved-report-filter:${user.agencyId}:${user.id}:${kind}:${tab ?? ''}`}))`;
      const [same, count] = await Promise.all([
        tx.savedReportFilter.findFirst({
          where: {
            AND: [mine, { name: { equals: dto.name, mode: 'insensitive' } }],
          },
          select: { id: true },
        }),
        tx.savedReportFilter.count({ where: mine }),
      ]);
      if (same) throw new ConflictException(SAVED_FILTER_EXISTS);
      if (count >= SAVED_FILTERS_PER_REPORT_MAX) {
        throw new ConflictException(SAVED_FILTER_FULL);
      }
      return tx.savedReportFilter.create({
        data: {
          agencyId: user.agencyId,
          ownerId: user.id,
          kind,
          tab,
          name: dto.name,
          q,
          status,
          costCentre,
          period,
          people,
        },
        select: SELECT,
      });
    });
    return toResponse(created);
  }

  /** Deletes the set from the person's list. The row stays, archived. 404 for anyone else's. */
  async remove(user: Caller, id: string, now = new Date()): Promise<void> {
    const { count } = await this.prisma.savedReportFilter.updateMany({
      where: {
        AND: [{ id }, savedReportFilterScope(user), { archivedAt: null }],
      },
      data: { archivedAt: now },
    });
    if (count === 0) throw new NotFoundException(NO_SAVED_FILTER);
  }
}
