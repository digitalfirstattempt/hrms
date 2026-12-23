import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { REJECTION_REASONS_MAX } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { submissionTotalsScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateRejectionReasonDto } from './dto/create-rejection-reason.dto.js';
import type { RejectionReasonAnalyticsQuery } from './dto/list-rejection-reason-analytics.query.js';
import type {
  RejectionReasonAnalytics,
  RejectionReasonPage,
  RejectionReasonResponse,
} from './dto/rejection-reason.response.js';
import type { UpdateRejectionReasonDto } from './dto/update-rejection-reason.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  label: true,
  vendorFeedback: true,
  vendorStatus: true,
} satisfies Prisma.RejectionReasonSelect;

export const NOT_FOUND = 'This rejection reason was not found.';
export const DUPLICATE = 'A rejection reason with this name already exists.';

/**
 * The catalog of reasons a submission is dropped for (T-882, F-149). Anyone who moves candidates
 * reads it; the Owner changes it (the controller's roles). One list per agency (T-1500, D-780):
 * the catalog is the caller's own, and the analytics are row-scoped through `submissionTotalsScope`.
 */
@Injectable()
export class RejectionReasonsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Reasons not archived, by name. */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<RejectionReasonPage> {
    const where = { agencyId: caller.agencyId, archivedAt: null };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.rejectionReason.findMany({
        where,
        select: SELECT,
        orderBy: [{ label: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.rejectionReason.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async create(
    caller: Caller,
    dto: CreateRejectionReasonDto,
  ): Promise<RejectionReasonResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The cap is counted then written: one lock per agency keeps two creates from both passing the count.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rejection_reasons:${caller.agencyId}`}))`;
        const count = await tx.rejectionReason.count({
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (count >= REJECTION_REASONS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${REJECTION_REASONS_MAX} rejection reasons. Archive one you no longer use first.`,
          );
        }
        return tx.rejectionReason.create({
          data: {
            agencyId: caller.agencyId,
            label: dto.label,
            vendorFeedback: dto.vendorFeedback,
            vendorStatus: dto.vendorStatus,
          },
          select: SELECT,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateRejectionReasonDto,
  ): Promise<RejectionReasonResponse> {
    try {
      const { count } = await this.prisma.rejectionReason.updateMany({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        data: {
          label: dto.label,
          vendorFeedback: dto.vendorFeedback,
          // `null` would fail the NOT NULL column: the DTO's @IsOptional lets it through, so leave it unchanged.
          vendorStatus: dto.vendorStatus ?? undefined,
        },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      return await this.prisma.rejectionReason.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a reason: it leaves the pick list, dropped candidates keep it. 404 when gone or already archived. */
  async archive(caller: Caller, id: string): Promise<RejectionReasonResponse> {
    const { count } = await this.prisma.rejectionReason.updateMany({
      where: { id, agencyId: caller.agencyId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.prisma.rejectionReason.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
  }

  /** Dropped live submissions in the caller's totals scope (counts only, T-2486a) grouped by reason (archived reasons included), most common first. */
  async analytics(
    caller: Caller,
    query: RejectionReasonAnalyticsQuery,
  ): Promise<RejectionReasonAnalytics> {
    const filters: Prisma.SubmissionWhereInput[] = [
      submissionTotalsScope(caller),
      LIVE_SUBMISSION,
      { stage: 'DROPPED' },
    ];
    if (query.vendorId)
      filters.push({ candidate: { vendorId: query.vendorId } });
    const groups = await this.prisma.submission.groupBy({
      by: ['rejectionReasonId'],
      where: { AND: filters },
      _count: { _all: true },
    });
    const reasons = await this.prisma.rejectionReason.findMany({
      where: {
        id: { in: groups.flatMap((g) => g.rejectionReasonId ?? []) },
        agencyId: caller.agencyId,
      },
      select: { id: true, label: true },
    });
    const labels = new Map(reasons.map((r) => [r.id, r.label]));
    const items = groups
      .map((g) => ({
        reasonId: g.rejectionReasonId,
        label: g.rejectionReasonId
          ? (labels.get(g.rejectionReasonId) ?? null)
          : null,
        count: g._count._all,
      }))
      .sort((a, b) => b.count - a.count);
    return { items, total: items.reduce((sum, i) => sum + i.count, 0) };
  }
}
