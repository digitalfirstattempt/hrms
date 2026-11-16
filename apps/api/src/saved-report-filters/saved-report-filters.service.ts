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
  name: true,
  q: true,
  status: true,
  costCentre: true,
  createdAt: true,
} satisfies Prisma.SavedReportFilterSelect;

type Row = Prisma.SavedReportFilterGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row): SavedReportFilterResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Saved report filters (T-1909, D-1909): a person's own named search, status and cost centre for one standard report.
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
    if (!canOpenReport(user.role, dto.kind)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const q = dto.q ?? null;
    const status = dto.status ?? null;
    const costCentre = dto.costCentre ?? null;
    if (status !== null) {
      const allowed = REPORT_STATUS_FILTER[dto.kind];
      if (!allowed) {
        throw new BadRequestException('This report has no status filter.');
      }
      if (!allowed.values.includes(status)) {
        throw new BadRequestException(`Choose a valid ${allowed.noun}.`);
      }
    }
    if (costCentre !== null && !REPORT_COST_CENTRE_FILTER.includes(dto.kind)) {
      throw new BadRequestException('This report has no cost centre filter.');
    }
    if (q === null && status === null && costCentre === null) {
      throw new BadRequestException(SAVED_FILTER_EMPTY);
    }
    const mine: Prisma.SavedReportFilterWhereInput = {
      AND: [
        savedReportFilterScope(user),
        { archivedAt: null },
        { kind: dto.kind },
      ],
    };
    const [same, count] = await Promise.all([
      this.prisma.savedReportFilter.findFirst({
        where: {
          AND: [mine, { name: { equals: dto.name, mode: 'insensitive' } }],
        },
        select: { id: true },
      }),
      this.prisma.savedReportFilter.count({ where: mine }),
    ]);
    if (same) throw new ConflictException(SAVED_FILTER_EXISTS);
    if (count >= SAVED_FILTERS_PER_REPORT_MAX) {
      throw new ConflictException(SAVED_FILTER_FULL);
    }
    const created = await this.prisma.savedReportFilter.create({
      data: {
        agencyId: user.agencyId,
        ownerId: user.id,
        kind: dto.kind,
        name: dto.name,
        q,
        status,
        costCentre,
      },
      select: SELECT,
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
