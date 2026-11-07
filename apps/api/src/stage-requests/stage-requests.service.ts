import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isOwner,
  STAGE_LABEL,
  STAGE_REQUEST_STATUS_LABEL,
  type Stage,
  type StageRequestStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  stageRequestScope,
  stageRequestWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertJoiningSet,
  assertRejectionReason,
  changeStage,
} from '../submissions/change-stage.js';
import { assertMoveAllowed } from '../pipeline-config/pipeline-rules.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import type { CreateStageRequestDto } from './dto/create-stage-request.dto.js';
import type { ListStageRequestsQuery } from './dto/list-stage-requests.query.js';
import type {
  StageRequestPage,
  StageRequestResponse,
} from './dto/stage-request.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
/** The person acting, whose name goes in a notification sentence. */
type Actor = Caller & Pick<SessionUser, 'name' | 'reportsToId'>;

export const ALREADY_PENDING =
  'A request for this candidate is already waiting for approval.';
export const OUT_OF_DATE =
  'This request is out of date: the candidate was moved by someone else after it was made. Ask again if it is still needed.';
export const NO_REQUEST = 'This request was not found.';
const SOMEONE_ELSE =
  'Someone else just decided this request. Refresh to see it.';

const STAGE_REQUEST_SELECT = {
  id: true,
  fromStage: true,
  toStage: true,
  rejectionReason: { select: { id: true, label: true } },
  status: true,
  createdAt: true,
  requestedBy: { select: { ...PERSON_SELECT, reportsToId: true } },
  submission: { select: SUBMISSION_BRIEF_SELECT },
  // Bounded by the status rules: asked, then at most one decision or cancel.
  statusChanges: {
    select: {
      note: true,
      createdAt: true,
      changedBy: { select: PERSON_SELECT },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.StageChangeRequestSelect;

type RequestRow = Prisma.StageChangeRequestGetPayload<{
  select: typeof STAGE_REQUEST_SELECT;
}>;

/**
 * Who may approve or reject a Recruiter's request (T-800, D-133): the Recruiter's direct line (their
 * Team Lead, or their Manager when they have no Team Lead), or the Owner for anyone. Same rule as leave.
 */
export function canDecideStageRequest(
  caller: Caller,
  requester: { reportsToId: string | null },
): boolean {
  return isOwner(caller.role) || requester.reportsToId === caller.id;
}

export function stageRequestAskedMessage(
  name: string,
  candidate: string,
  to: Stage,
): string {
  return `${name} asked to move ${candidate} to ${STAGE_LABEL[to]}.`;
}

export function stageRequestDecidedMessage(
  name: string,
  candidate: string,
  to: Stage,
  decision: 'APPROVED' | 'REJECTED',
  note: string | null,
): string {
  const verb = decision === 'APPROVED' ? 'approved' : 'rejected';
  const base = `${name} ${verb} moving ${candidate} to ${STAGE_LABEL[to]}.`;
  return note ? `${base} ${note}` : base;
}

/** The stage-log note an approved move carries, so the log says who asked. */
export function approvedMoveNote(
  requester: string,
  note: string | null,
): string {
  return note
    ? `Approved request from ${requester}: ${note}`
    : `Approved request from ${requester}`;
}

function toResponse(caller: Caller, row: RequestRow): StageRequestResponse {
  const { statusChanges, requestedBy, createdAt, ...fields } = row;
  const decision = row.status === 'PENDING' ? null : statusChanges.at(-1);
  const pending = row.status === 'PENDING';
  return {
    ...fields,
    requestedBy: {
      id: requestedBy.id,
      name: requestedBy.name,
      role: requestedBy.role,
    },
    requestedAt: createdAt.toISOString(),
    note: statusChanges[0]?.note ?? null,
    decidedBy: decision?.changedBy ?? null,
    decidedAt: decision?.createdAt.toISOString() ?? null,
    decisionNote: decision?.note ?? null,
    canDecide:
      pending &&
      caller.role !== 'RECRUITER' &&
      canDecideStageRequest(caller, requestedBy),
    canCancel: pending && requestedBy.id === caller.id,
  };
}

/**
 * A Recruiter asks for a candidate's move to Selected, Joined or Dropped; their direct line (or the
 * Owner) approves or rejects (T-800, D-133). Approving makes the move through `changeStage`, the code
 * `POST /submissions/:id/move` uses, so the stage log and its side effects are the same. Every
 * status change writes a `stage_request_status_changes` row in the same transaction.
 */
@Injectable()
export class StageRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListStageRequestsQuery,
  ): Promise<StageRequestPage> {
    const filters: Prisma.StageChangeRequestWhereInput[] = [
      stageRequestScope(caller),
      { submission: LIVE_SUBMISSION },
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.toDecide) {
      // The same rule as `canDecideStageRequest`, as a `where`.
      filters.push({ status: 'PENDING' });
      if (!isOwner(caller.role)) {
        filters.push({ requestedBy: { reportsToId: caller.id } });
      }
    }
    if (query.q) filters.push({ submission: submissionSearch(query.q) });
    const where: Prisma.StageChangeRequestWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.stageChangeRequest.findMany({
        where,
        select: STAGE_REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.stageChangeRequest.count({ where }),
    ]);
    return {
      items: rows.map((row) => toResponse(caller, row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Asks for a move as `PENDING`, writes the first audit row and tells the approver. The submission
   * must be the caller's own (404 otherwise); 400 for the stage it is already at or Joined before the
   * joining date is set; 409 while another request for it is pending (also when two arrive at once).
   */
  async create(
    caller: Actor,
    dto: CreateStageRequestDto,
  ): Promise<StageRequestResponse> {
    const submission = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          submissionWriteScope(caller),
          LIVE_SUBMISSION,
        ],
      },
      select: { id: true, stage: true, candidate: { select: { name: true } } },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage === dto.stage) {
      throw new BadRequestException(
        `This candidate is already at ${STAGE_LABEL[dto.stage]}.`,
      );
    }
    await assertJoiningSet(this.prisma, submission.id, dto.stage);
    await assertMoveAllowed(this.prisma, {
      submissionId: submission.id,
      from: submission.stage,
      to: dto.stage,
      note: dto.note,
    });
    await assertRejectionReason(
      this.prisma,
      caller.agencyId,
      dto.stage,
      dto.rejectionReasonId,
    );
    const pending = await this.prisma.stageChangeRequest.findFirst({
      where: { submissionId: submission.id, status: 'PENDING' },
      select: { id: true },
    });
    if (pending) throw new ConflictException(ALREADY_PENDING);
    const approver = caller.reportsToId
      ? await this.prisma.user.findUnique({
          where: { id: caller.reportsToId },
          select: { id: true, archivedAt: true },
        })
      : null;
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const row = await tx.stageChangeRequest.create({
          data: {
            submissionId: submission.id,
            requestedById: caller.id,
            fromStage: submission.stage,
            toStage: dto.stage,
            rejectionReasonId: dto.rejectionReasonId ?? null,
            statusChanges: {
              create: {
                fromStatus: null,
                toStatus: 'PENDING',
                changedById: caller.id,
                note: dto.note ?? null,
              },
            },
          },
          select: { id: true },
        });
        // An archived approver can't read the bell; the Owner can still decide it from the list.
        if (approver && !approver.archivedAt) {
          await createNotifications(tx, [
            {
              userId: approver.id,
              kind: 'STAGE_CHANGE_ASKED',
              message: stageRequestAskedMessage(
                caller.name,
                submission.candidate.name,
                dto.stage,
              ),
            },
          ]);
        }
        return row.id;
      });
      return await this.findOne(caller, id);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_PENDING);
      throw error;
    }
  }

  /**
   * Approves or rejects a pending request. 404 outside the caller's scope, 403 when they may see it
   * but not decide it, 409 when it is no longer pending (also when two people decide at once) or,
   * on approval, when the candidate is no longer at the stage the Recruiter asked from. Approving
   * moves the stage in the same transaction; rejecting changes nothing but the request.
   */
  async decide(
    caller: Actor,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ): Promise<StageRequestResponse> {
    const request = await this.visible(caller, id, true);
    if (!canDecideStageRequest(caller, request.requestedBy)) {
      throw new ForbiddenException(
        'Only the Recruiter’s Team Lead or Manager, or the Owner, can approve or reject this request.',
      );
    }
    const candidate = request.submission.candidate.name;
    await this.settle(caller, request, to, note, async (tx) => {
      if (to === 'APPROVED') {
        const current = await tx.submission.findUniqueOrThrow({
          where: { id: request.submission.id },
          select: { stage: true },
        });
        if (current.stage !== request.fromStage) {
          throw new ConflictException(
            `This candidate is no longer at ${STAGE_LABEL[request.fromStage]}. Reject this request and ask again.`,
          );
        }
        await assertJoiningSet(tx, request.submission.id, request.toStage);
        // A rule tightened since the request was made applies to the approval too (T-836, D-662).
        await assertMoveAllowed(tx, {
          submissionId: request.submission.id,
          from: request.fromStage,
          to: request.toStage,
          note: request.statusChanges[0]?.note ?? null,
        });
        await changeStage(tx, {
          submissionId: request.submission.id,
          from: request.fromStage,
          to: request.toStage,
          changedById: caller.id,
          rejectionReasonId: request.rejectionReason?.id ?? null,
          note: approvedMoveNote(
            request.requestedBy.name,
            request.statusChanges[0]?.note ?? null,
          ),
        });
      }
      await createNotifications(tx, [
        {
          userId: request.requestedBy.id,
          kind: 'STAGE_CHANGE_DECIDED',
          message: stageRequestDecidedMessage(
            caller.name,
            candidate,
            request.toStage,
            to,
            note,
          ),
        },
      ]);
    });
    return this.findOne(caller, id);
  }

  /** Cancels the caller's own request while it is pending. */
  async cancel(
    caller: Actor,
    id: string,
    note: string | null,
  ): Promise<StageRequestResponse> {
    const request = await this.visible(caller, id, true);
    if (request.requestedBy.id !== caller.id) {
      throw new ForbiddenException('Only the person who asked can cancel it.');
    }
    await this.settle(caller, request, 'CANCELLED', note);
    return this.findOne(caller, id);
  }

  private async findOne(
    caller: Caller,
    id: string,
  ): Promise<StageRequestResponse> {
    return toResponse(caller, await this.visible(caller, id));
  }

  /** A request in the caller's scope on a live submission, or 404 (out of scope looks like missing). */
  private async visible(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<RequestRow> {
    const row = await this.prisma.stageChangeRequest.findFirst({
      where: {
        AND: [
          { id },
          forWrite ? stageRequestWriteScope(caller) : stageRequestScope(caller),
          { submission: LIVE_SUBMISSION },
        ],
      },
      select: STAGE_REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException(NO_REQUEST);
    return row;
  }

  /**
   * Moves a PENDING request to `to` and writes the audit row, in one transaction, with whatever
   * `inTransaction` adds (the stage move and the notice). The update is guarded by PENDING, so two
   * people deciding at once get 409 for the second.
   */
  private async settle(
    caller: Caller,
    request: RequestRow,
    to: Exclude<StageRequestStatus, 'PENDING'>,
    note: string | null,
    inTransaction?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    if (request.status === 'OUT_OF_DATE') {
      throw new ConflictException(OUT_OF_DATE);
    }
    if (request.status !== 'PENDING') {
      throw new ConflictException(
        `This request is already ${STAGE_REQUEST_STATUS_LABEL[request.status].toLowerCase()}.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.stageChangeRequest.updateMany({
        where: { id: request.id, status: 'PENDING' },
        data: { status: to },
      });
      if (count === 0) throw new ConflictException(SOMEONE_ELSE);
      await tx.stageRequestStatusChange.create({
        data: {
          requestId: request.id,
          fromStatus: 'PENDING',
          toStatus: to,
          changedById: caller.id,
          note,
        },
      });
      await inTransaction?.(tx);
    });
  }
}
