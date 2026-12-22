import {
  canSeeRequirementBilling,
  isInterviewNotRecorded,
  isInterviewPending,
  STAGES,
} from '@fa/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope, submissionScope } from '../common/data-scope.js';
import { fromDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PipelineBilling,
  PipelineCandidate,
  RequirementPipelinePage,
} from './dto/requirement-pipeline.response.js';
import type { RequirementPipelineQuery } from './dto/requirement-pipeline.query.js';
import { positionOutcomeWhere, positionScope } from './position-counts.js';
import { NOT_FOUND } from './requirements.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * Interview rounds returned per candidate. More than this is not a real pipeline; the
 * Interviews page lists every round.
 */
export const MAX_PIPELINE_INTERVIEWS = 20;

const PIPELINE_SELECT = {
  id: true,
  stage: true,
  createdAt: true,
  candidate: {
    select: { id: true, code: true, name: true, currentCompany: true },
  },
  owner: { select: { id: true, name: true } },
  interviews: {
    select: {
      id: true,
      round: true,
      scheduledAt: true,
      timeSet: true,
      status: true,
      rescheduleCount: true,
      result: true,
    },
    orderBy: [{ round: 'asc' }, { id: 'asc' }],
    take: MAX_PIPELINE_INTERVIEWS,
  },
  joining: { select: { id: true, joiningDate: true } },
  stageChanges: {
    select: { createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
} satisfies Prisma.SubmissionSelect;

/**
 * One requirement's candidates by pipeline stage (T-794, F-023). Read-only: stage moves stay in
 * `SubmissionsService`. The requirement is found with `requirementScope` (archived ones still
 * open, out of scope = 404) and its submissions with `submissionScope`, so a Recruiter sees their
 * own candidates and a TL their team's, the same as the board. An archived submission or
 * candidate is left out; the requirement's own archive is not, so an archived requirement keeps
 * its history on screen. `outcome` keeps one position-count bucket by the counts' own rule and scope (T-2493), and
 * then the stage chips count inside that bucket.
 */
@Injectable()
export class RequirementPipelineService {
  constructor(private readonly prisma: PrismaService) {}

  async pipeline(
    caller: Caller,
    id: string,
    query: RequirementPipelineQuery,
  ): Promise<RequirementPipelinePage> {
    // A position-count bucket (T-2493, D-22493) reads exactly what the count counts: live submissions in scope, so an
    // archived requirement's buckets are empty, like its counts. Without one the history stays on screen.
    const base: Prisma.SubmissionWhereInput = query.outcome
      ? {
          AND: [
            { requirementId: id },
            ...positionScope(caller),
            positionOutcomeWhere(query.outcome),
          ],
        }
      : {
          AND: [
            { requirementId: id },
            submissionScope(caller),
            { archivedAt: null, candidate: { archivedAt: null } },
          ],
        };
    const where: Prisma.SubmissionWhereInput = query.stage
      ? { AND: [base, { stage: query.stage }] }
      : base;
    const withBilling = canSeeRequirementBilling(caller.role);

    return this.prisma.$transaction(async (tx) => {
      const requirement = await tx.requirement.findFirst({
        where: { AND: [{ id }, requirementScope(caller)] },
        select: { id: true },
      });
      if (!requirement) throw new NotFoundException(NOT_FOUND);

      const rows = await tx.submission.findMany({
        where,
        select: PIPELINE_SELECT,
        // The Prisma enum sorts in `STAGES` order, so a page reads stage by stage.
        orderBy: [{ stage: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      });
      const total = await tx.submission.count({ where });
      const counts = await tx.submission.groupBy({
        by: ['stage'],
        where: base,
        _count: { _all: true },
      });
      const submissionIds = rows.map((r) => r.id);
      const selected = await tx.submissionStageChange.groupBy({
        by: ['submissionId'],
        where: { submissionId: { in: submissionIds }, toStage: 'SELECTED' },
        _max: { createdAt: true },
      });
      const billing = withBilling
        ? await this.billing(tx, submissionIds)
        : undefined;
      const selectedAt = new Map(
        selected.map((s) => [s.submissionId, s._max.createdAt]),
      );
      const now = new Date();
      const countOf = new Map(counts.map((c) => [c.stage, c._count._all]));

      return {
        items: rows.map(({ stageChanges, createdAt, ...row }) => {
          const item: PipelineCandidate = {
            ...row,
            stageSince: (stageChanges[0]?.createdAt ?? createdAt).toISOString(),
            selectedAt: selectedAt.get(row.id)?.toISOString() ?? null,
            interviews: row.interviews.map(({ result, ...i }) => {
              const state = [
                i.status,
                i.scheduledAt,
                result,
                row.stage,
                now,
                i.timeSet,
              ] as const;
              return {
                ...i,
                scheduledAt: i.scheduledAt.toISOString(),
                pending: isInterviewPending(...state),
                notRecorded: isInterviewNotRecorded(...state),
              };
            }),
            joining: row.joining && {
              id: row.joining.id,
              joiningDate: fromDbDate(row.joining.joiningDate),
            },
          };
          if (billing) item.billing = billing.get(row.id) ?? null;
          return item;
        }),
        total,
        page: query.page,
        pageSize: query.pageSize,
        stages: STAGES.map((stage) => ({
          stage,
          total: countOf.get(stage) ?? 0,
        })),
      };
    }, READ_TRANSACTION);
  }

  /**
   * The invoice line in force for each submission: a selection-based line points at the
   * submission, a joining-based one at its joining. A voided invoice has archived its lines.
   */
  private async billing(
    tx: Prisma.TransactionClient,
    submissionIds: string[],
  ): Promise<Map<string, PipelineBilling>> {
    const lines = await tx.invoiceLine.findMany({
      where: {
        archivedAt: null,
        OR: [
          { submissionId: { in: submissionIds } },
          { joining: { submissionId: { in: submissionIds } } },
        ],
      },
      select: {
        feePaise: true,
        submissionId: true,
        joining: { select: { submissionId: true } },
        invoice: { select: { id: true, number: true } },
      },
      // Oldest first: when a submission has two live lines the newest one is set last and wins, on every read.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const bySubmission = new Map<string, PipelineBilling>();
    for (const line of lines) {
      const submissionId = line.submissionId ?? line.joining?.submissionId;
      if (!submissionId) continue;
      bySubmission.set(submissionId, {
        invoiceId: line.invoice.id,
        number: line.invoice.number,
        feePaise: line.feePaise,
      });
    }
    return bySubmission;
  }
}
