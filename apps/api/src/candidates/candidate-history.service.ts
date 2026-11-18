import { Injectable } from '@nestjs/common';
import type { Stage } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { stageChangeScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCandidateVisible } from './candidate-visible.js';
import type {
  CandidateHistoryPage,
  CandidateHistoryResponse,
} from './dto/candidate-history.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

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
  submission: {
    select: {
      requirement: {
        select: {
          id: true,
          code: true,
          title: true,
          client: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.SubmissionStageChangeSelect;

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
 * The candidate's history (T-809, F-028): every stage move of every submission the caller can see
 * (`stageChangeScope`), newest first, with the moves an approved request made marked. The
 * candidate itself follows `candidateScope` (404 outside it); an archived candidate or submission
 * keeps its history readable.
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
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submissionStageChange.findMany({
        where,
        select: HISTORY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submissionStageChange.count({ where }),
    ]);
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
      items: rows.map(({ submission, changedBy, createdAt, ...row }) => {
        const request = approvedRequestFor(
          { ...row, changedById: changedBy.id, createdAt },
          approved,
        );
        return {
          ...row,
          requirement: submission.requirement,
          changedBy,
          createdAt: createdAt.toISOString(),
          approvedRequest: request && {
            requestedBy: request.requestedBy,
            requestedAt: request.createdAt.toISOString(),
          },
        } satisfies CandidateHistoryResponse;
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
