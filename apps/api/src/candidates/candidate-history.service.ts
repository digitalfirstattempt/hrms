import { Injectable } from '@nestjs/common';
import type { Stage } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { stageChangeScope, submissionScope } from '../common/data-scope.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCandidateVisible } from './candidate-visible.js';
import type {
  CandidateHistoryPage,
  CandidateHistoryResponse,
} from './dto/candidate-history.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** The job a submission is for, on a stage or an outcome row. */
const SUBMISSION_JOB_SELECT = {
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.SubmissionSelect;

const HISTORY_SELECT = {
  id: true,
  submissionId: true,
  fromStage: true,
  toStage: true,
  fromStatus: true,
  toStatus: true,
  note: true,
  createdAt: true,
  changedBy: { select: PERSON_SELECT },
  submission: { select: SUBMISSION_JOB_SELECT },
} satisfies Prisma.SubmissionStageChangeSelect;

const OUTCOME_CHANGE_SELECT = {
  id: true,
  submissionId: true,
  fromStatus: true,
  toStatus: true,
  note: true,
  createdAt: true,
  changedBy: { select: PERSON_SELECT },
  submission: { select: SUBMISSION_JOB_SELECT },
} satisfies Prisma.SubmissionPostInterviewChangeSelect;

const OWNER_CHANGE_SELECT = {
  id: true,
  createdAt: true,
  fromOwner: { select: PERSON_SELECT },
  toOwner: { select: PERSON_SELECT },
  changedBy: { select: PERSON_SELECT },
} satisfies Prisma.CandidateOwnerChangeSelect;

const APPROVED_SELECT = {
  submissionId: true,
  fromStage: true,
  toStage: true,
  createdAt: true,
  requestedBy: { select: PERSON_SELECT },
  statusChanges: {
    where: { toStatus: 'APPROVED' },
    select: { changedById: true, createdAt: true },
    take: 1,
  },
} satisfies Prisma.StageChangeRequestSelect;

type ApprovedRow = Prisma.StageChangeRequestGetPayload<{
  select: typeof APPROVED_SELECT;
}>;

/**
 * An approval writes the stage-log row in the same transaction as the request's APPROVED row, so
 * the two carry the same submission, stages and approver and times a moment apart.
 */
const SAME_TRANSACTION_MS = 60_000;

/**
 * The approved request that made a stage move, or null for a move made directly. The log row has no
 * link to the request (T-800 keeps the two tables apart), so it is matched on what both record.
 */
export function approvedRequestFor(
  move: {
    submissionId: string;
    fromStage: Stage | null;
    toStage: Stage;
    changedById: string;
    createdAt: Date;
  },
  approved: readonly ApprovedRow[],
): ApprovedRow | null {
  return (
    approved.find((request) => {
      const approval = request.statusChanges[0];
      return (
        approval !== undefined &&
        request.submissionId === move.submissionId &&
        request.fromStage === move.fromStage &&
        request.toStage === move.toStage &&
        approval.changedById === move.changedById &&
        Math.abs(approval.createdAt.getTime() - move.createdAt.getTime()) <=
          SAME_TRANSACTION_MS
      );
    }) ?? null
  );
}

/**
 * Newest first across the sources: by time, then by id so rows written in the same moment keep one order
 * (T-2446c). Pure, so the order is tested without a database.
 */
export function newestFirst<T extends { id: string; createdAt: Date }>(
  a: T,
  b: T,
): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * The candidate's history (T-809, F-028): every stage move of every submission the caller can see
 * (`stageChangeScope`), newest first, with the moves an approved request made marked, merged with every
 * reassign of the candidate (T-2446c, `candidate_owner_changes` of the caller's agency) and every post-interview
 * outcome change of the submissions in `submissionScope` (T-2504, `submission_post_interview_changes`). The candidate
 * itself follows `candidateScope` (404 outside it, before anything else is read), so whoever sees the
 * candidate sees its reassigns; an archived candidate or submission keeps its history readable.
 */
@Injectable()
export class CandidateHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    candidateId: string,
    query: PaginationQuery,
  ): Promise<CandidateHistoryPage> {
    await assertCandidateVisible(this.prisma, caller, candidateId, false);
    const where: Prisma.SubmissionStageChangeWhereInput = {
      AND: [stageChangeScope(caller), { submission: { candidateId } }],
    };
    const ownerWhere: Prisma.CandidateOwnerChangeWhereInput = {
      candidateId,
      agencyId: caller.agencyId,
    };
    const outcomeWhere: Prisma.SubmissionPostInterviewChangeWhereInput = {
      submission: { AND: [submissionScope(caller), { candidateId }] },
    };
    // A merged page can hold rows of any source, so read the top `page * pageSize` of each (bounded by the
    // page asked), merge and cut the page out.
    const take = query.page * query.pageSize;
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const [
      stageRows,
      stageTotal,
      ownerRows,
      ownerTotal,
      outcomeRows,
      outcomeTotal,
    ] = await this.prisma.$transaction([
      this.prisma.submissionStageChange.findMany({
        where,
        select: HISTORY_SELECT,
        orderBy,
        take,
      }),
      this.prisma.submissionStageChange.count({ where }),
      this.prisma.candidateOwnerChange.findMany({
        where: ownerWhere,
        select: OWNER_CHANGE_SELECT,
        orderBy,
        take,
      }),
      this.prisma.candidateOwnerChange.count({ where: ownerWhere }),
      this.prisma.submissionPostInterviewChange.findMany({
        where: outcomeWhere,
        select: OUTCOME_CHANGE_SELECT,
        orderBy,
        take,
      }),
      this.prisma.submissionPostInterviewChange.count({
        where: outcomeWhere,
      }),
    ]);
    const merged = [
      ...stageRows.map((row) => ({ kind: 'STAGE' as const, row })),
      ...ownerRows.map((row) => ({ kind: 'REASSIGN' as const, row })),
      ...outcomeRows.map((row) => ({ kind: 'OUTCOME' as const, row })),
    ]
      .sort((a, b) => newestFirst(a.row, b.row))
      .slice((query.page - 1) * query.pageSize, take);
    const rows = merged.flatMap((m) => (m.kind === 'STAGE' ? [m.row] : []));
    const approved =
      rows.length === 0
        ? []
        : await this.prisma.stageChangeRequest.findMany({
            where: {
              status: 'APPROVED',
              submissionId: {
                in: [...new Set(rows.map((r) => r.submissionId))],
              },
            },
            select: APPROVED_SELECT,
          });
    return {
      items: merged.map((m): CandidateHistoryResponse => {
        if (m.kind === 'REASSIGN') {
          const { id, createdAt, fromOwner, toOwner, changedBy } = m.row;
          return {
            id,
            type: 'REASSIGN',
            submissionId: null,
            requirement: null,
            fromStage: null,
            toStage: null,
            fromStatus: null,
            toStatus: null,
            note: null,
            changedBy,
            createdAt: createdAt.toISOString(),
            approvedRequest: null,
            fromOwner,
            toOwner,
            fromOutcome: null,
            toOutcome: null,
          };
        }
        if (m.kind === 'OUTCOME') {
          return {
            id: m.row.id,
            type: 'OUTCOME',
            submissionId: m.row.submissionId,
            requirement: m.row.submission.requirement,
            fromStage: null,
            toStage: null,
            fromStatus: null,
            toStatus: null,
            note: m.row.note,
            changedBy: m.row.changedBy,
            createdAt: m.row.createdAt.toISOString(),
            approvedRequest: null,
            fromOwner: null,
            toOwner: null,
            fromOutcome: m.row.fromStatus,
            toOutcome: m.row.toStatus,
          };
        }
        const { submission, changedBy, createdAt, ...row } = m.row;
        const request = approvedRequestFor(
          { ...row, changedById: changedBy.id, createdAt },
          approved,
        );
        return {
          ...row,
          type: 'STAGE',
          requirement: submission.requirement,
          changedBy,
          createdAt: createdAt.toISOString(),
          approvedRequest: request && {
            requestedBy: request.requestedBy,
            requestedAt: request.createdAt.toISOString(),
          },
          fromOwner: null,
          toOwner: null,
          fromOutcome: null,
          toOutcome: null,
        };
      }),
      total: stageTotal + ownerTotal + outcomeTotal,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
