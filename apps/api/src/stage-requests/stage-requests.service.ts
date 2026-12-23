import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isNotJoinedMove,
  isOwner,
  isRecruiter,
  POST_INTERVIEW_STATUS_LABEL,
  STAGE_REQUEST_STATUS_LABEL,
  type PostInterviewStatus,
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
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { ALREADY_PENDING, raiseStageRequest } from './raise-stage-request.js';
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
  assertDroppedOn,
  assertJoiningSet,
  assertOutcomeDecider,
  assertRejectionReason,
  assertStatusFits,
  changeStage,
} from '../submissions/change-stage.js';
import {
  assertMoveAllowed,
  loadStageNames,
  type StageNamer,
} from '../pipeline-config/pipeline-rules.js';
import {
  NOT_OUTCOME_DECIDER,
  NO_SUBMISSION,
} from '../submissions/submission-messages.js';
import { setPostInterviewStatus } from '../submissions/post-interview-status.js';
import {
  JOINING_CONFIRMER_CLIENT,
  NOT_JOINED_REQUEST,
  confirmsJoined,
  decidesOnboarding,
  joiningConfirmerOf,
  onboardingDecidedClients,
  onboardingOwnedClients,
} from '../clients/onboarding-owner.js';
import type { CreateStageRequestDto } from './dto/create-stage-request.dto.js';
import type { ListStageRequestsQuery } from './dto/list-stage-requests.query.js';
import type {
  StageRequestPage,
  StageRequestResponse,
} from './dto/stage-request.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'> &
  Partial<Pick<SessionUser, 'reportsToId' | 'recordScope' | 'branch'>>;
/** The person acting, whose name goes in a notification sentence. */
type Actor = Caller & Pick<SessionUser, 'name' | 'reportsToId'>;

export {
  ALREADY_PENDING,
  stageRequestAskedMessage,
} from './raise-stage-request.js';
export const OUT_OF_DATE =
  'This request is out of date: the candidate was moved by someone else after it was made. Ask again if it is still needed.';
export const NO_REQUEST = 'This request was not found.';
const SOMEONE_ELSE =
  'Someone else just decided this request. Refresh to see it.';
/** A Team Lead or Manager asks only for Joined; every other move is theirs to make (T-2363, D-22363). */
export const ONLY_JOINED_ASKED =
  'Move the candidate yourself. Only a move to Joined is sent to the onboarding owner.';
/** The onboarding owner asking themselves (T-2363). */
export const CONFIRM_JOINED_YOURSELF =
  'You confirm Joined for this client. Move the candidate to Joined yourself.';
export const NOT_LINE_DECIDER =
  'Only the Recruiter’s Team Lead or Manager, or the Owner, can approve or reject this request.';
export const NOT_JOINED_DECIDER =
  "Only the client's onboarding owner or the Owner can confirm Joined.";

/** The brief submission of a request, plus who confirms Joined at its client (T-2363) and whether it has a joining (T-2513). */
const REQUEST_SUBMISSION_SELECT = {
  ...SUBMISSION_BRIEF_SELECT,
  joining: { select: { id: true } },
  requirement: {
    select: {
      ...SUBMISSION_BRIEF_SELECT.requirement.select,
      client: {
        select: {
          ...SUBMISSION_BRIEF_SELECT.requirement.select.client.select,
          ...JOINING_CONFIRMER_CLIENT,
        },
      },
    },
  },
} satisfies Prisma.SubmissionSelect;

const STAGE_REQUEST_SELECT = {
  id: true,
  fromStage: true,
  toStage: true,
  toStatus: true,
  postInterviewStatus: true,
  droppedOn: true,
  rejectionReason: { select: { id: true, label: true } },
  status: true,
  createdAt: true,
  requestedBy: {
    select: {
      ...PERSON_SELECT,
      reportsToId: true,
      reportsTo: { select: { id: true, name: true } },
    },
  },
  submission: { select: REQUEST_SUBMISSION_SELECT },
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

/** What `canDecideStageRequest` reads of a request. */
type DecidableRequest = {
  fromStage: Stage;
  toStage: Stage;
  requestedBy: { reportsToId: string | null };
  submission: {
    joining: { id: string } | null;
    requirement: { client: Parameters<typeof confirmsJoined>[1] };
  };
};

/**
 * Whether the request would record Not joined (`isNotJoinedMove`), on the joining as it is now, not as it was when asked
 * (T-2513, D-22513): the approval's `assertOutcomeDecider` reads it the same way.
 */
function asksNotJoined(
  request: Pick<DecidableRequest, 'fromStage' | 'toStage'> & {
    submission: Pick<DecidableRequest['submission'], 'joining'>;
  },
): boolean {
  return isNotJoinedMove(
    request.fromStage,
    request.toStage,
    request.submission.joining !== null,
  );
}

/** The day a drop request records (T-2513, D-22513): the day given, else (a row before T-2513) the India day it was made. */
function dropDayOfRequest(
  request: Pick<RequestRow, 'toStage' | 'droppedOn' | 'createdAt'>,
): string | null {
  if (request.toStage !== 'DROPPED') return null;
  return fromDbDate(request.droppedOn) ?? indiaDay(request.createdAt);
}

/**
 * Who may approve or reject a request. Joined (T-2363, D-22363): only the client's effective onboarding owner or the
 * Owner (`confirmsJoined`), whoever asked. Not joined (a drop of a candidate with a joining date who has not joined, T-2513,
 * D-22513): the client's onboarding owner, its Manager or the Owner (`decidesOnboarding`, D-22240). Any other Selected or
 * Dropped (T-800, D-133): the Recruiter's direct line (their
 * Team Lead, or their Manager when they have no Team Lead), or the Owner for anyone. Same rule as leave.
 */
export function canDecideStageRequest(
  caller: Caller,
  request: DecidableRequest,
): boolean {
  if (request.toStage === 'JOINED') {
    return confirmsJoined(caller, request.submission.requirement.client);
  }
  if (asksNotJoined(request)) {
    return decidesOnboarding(caller, request.submission.requirement.client);
  }
  return isOwner(caller.role) || request.requestedBy.reportsToId === caller.id;
}

/** The requests `canDecideStageRequest` lets a caller who is not the Owner decide, as a `where` (T-2363, T-2513). */
export function toDecideWhere(
  caller: Caller,
): Prisma.StageChangeRequestWhereInput {
  const line: Prisma.StageChangeRequestWhereInput = {
    toStage: { not: 'JOINED' },
    requestedBy: { reportsToId: caller.id },
    NOT: NOT_JOINED_REQUEST,
  };
  const owned = onboardingOwnedClients(caller);
  const decided = onboardingDecidedClients(caller);
  const joining: Prisma.StageChangeRequestWhereInput[] = [];
  if (owned) {
    joining.push({
      toStage: 'JOINED',
      submission: { requirement: { client: owned } },
    });
  }
  if (decided) {
    joining.push({
      AND: [
        NOT_JOINED_REQUEST,
        { submission: { requirement: { client: decided } } },
      ],
    });
  }
  return joining.length > 0 ? { OR: [line, ...joining] } : line;
}

export function stageRequestDecidedMessage(
  name: string,
  candidate: string,
  to: Stage,
  decision: 'APPROVED' | 'REJECTED',
  note: string | null,
  nameOf: StageNamer,
): string {
  const verb = decision === 'APPROVED' ? 'approved' : 'rejected';
  const base = `${name} ${verb} moving ${candidate} to ${nameOf(to)}.`;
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

/** The outcome-log note when an approval sets the outcome a result asked for (T-2479): the request's own note. */
export function approvedOutcomeNote(
  to: PostInterviewStatus,
  note: string | null,
): string {
  return `Approved: ${note ?? POST_INTERVIEW_STATUS_LABEL[to]}`;
}

function toResponse(caller: Caller, row: RequestRow): StageRequestResponse {
  const { statusChanges, requestedBy, createdAt, submission, ...fields } = row;
  const decision = row.status === 'PENDING' ? null : statusChanges.at(-1);
  const pending = row.status === 'PENDING';
  const { requirement } = submission;
  return {
    ...fields,
    submission: {
      id: submission.id,
      stage: submission.stage,
      candidate: submission.candidate,
      requirement: {
        id: requirement.id,
        code: requirement.code,
        title: requirement.title,
        client: { id: requirement.client.id, name: requirement.client.name },
      },
    },
    approver:
      row.toStage === 'JOINED' || asksNotJoined(row)
        ? joiningConfirmerOf(requirement.client)
        : requestedBy.reportsTo,
    requestedBy: {
      id: requestedBy.id,
      name: requestedBy.name,
      role: requestedBy.role,
    },
    droppedOn: dropDayOfRequest(row),
    requestedAt: createdAt.toISOString(),
    note: statusChanges[0]?.note ?? null,
    decidedBy: decision?.changedBy ?? null,
    decidedAt: decision?.createdAt.toISOString() ?? null,
    decisionNote: decision?.note ?? null,
    canDecide:
      pending &&
      !isRecruiter(caller.role) &&
      canDecideStageRequest(caller, row),
    canCancel: pending && requestedBy.id === caller.id,
  };
}

/**
 * A Recruiter asks for a candidate's move to Selected, Joined or Dropped; `canDecideStageRequest` says who
 * approves or rejects (T-800, D-133). Approving makes the move through `changeStage`, the code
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
      if (!isOwner(caller.role)) filters.push(toDecideWhere(caller));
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
   * joining date is set, or for a drop day in the future (T-2513); 409 while another request for it is pending (also when two arrive at once).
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
      select: {
        id: true,
        stage: true,
        candidate: { select: { name: true } },
        requirement: {
          select: { client: { select: JOINING_CONFIRMER_CLIENT } },
        },
      },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    // A Team Lead or Manager asks only for Joined, and only when someone else confirms it (T-2363, D-22363).
    if (!isRecruiter(caller.role)) {
      if (dto.stage !== 'JOINED') {
        throw new BadRequestException(ONLY_JOINED_ASKED);
      }
      if (confirmsJoined(caller, submission.requirement.client)) {
        throw new BadRequestException(CONFIRM_JOINED_YOURSELF);
      }
    }
    if (submission.stage === dto.stage) {
      const nameOf = await loadStageNames(this.prisma, caller.agencyId);
      throw new BadRequestException(
        `This candidate is already at ${nameOf(dto.stage)}.`,
      );
    }
    await assertStatusFits(this.prisma, caller.agencyId, dto.stage, dto.status);
    assertDroppedOn(dto.stage, dto.droppedOn);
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
    try {
      const id = await this.prisma.$transaction((tx) =>
        raiseStageRequest(tx, {
          submissionId: submission.id,
          candidateName: submission.candidate.name,
          requester: caller,
          from: submission.stage,
          to: dto.stage,
          toStatus: dto.status ?? null,
          rejectionReasonId: dto.rejectionReasonId,
          note: dto.note,
          droppedOn: dto.droppedOn,
        }),
      );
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
    if (!canDecideStageRequest(caller, request)) {
      throw new ForbiddenException(
        request.toStage === 'JOINED'
          ? NOT_JOINED_DECIDER
          : asksNotJoined(request)
            ? NOT_OUTCOME_DECIDER
            : NOT_LINE_DECIDER,
      );
    }
    const candidate = request.submission.candidate.name;
    await this.settle(caller, request, to, note, async (tx) => {
      const nameOf = await loadStageNames(tx, caller.agencyId);
      if (to === 'APPROVED') {
        const current = await tx.submission.findUniqueOrThrow({
          where: { id: request.submission.id },
          select: { stage: true },
        });
        if (current.stage !== request.fromStage) {
          throw new ConflictException(
            `This candidate is no longer at ${nameOf(request.fromStage)}. Reject this request and ask again.`,
          );
        }
        await assertJoiningSet(tx, request.submission.id, request.toStage);
        // Approving a Joined or Not joined from Pending is that confirmation (T-2240, D-22240).
        await assertOutcomeDecider(tx, caller, {
          submissionId: request.submission.id,
          from: request.fromStage,
          to: request.toStage,
        });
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
          status: request.toStatus,
          // The day the person left, not the day of the approval (T-2513, D-22513).
          droppedOn: dropDayOfRequest(request) ?? undefined,
          note: approvedMoveNote(
            request.requestedBy.name,
            request.statusChanges[0]?.note ?? null,
          ),
        });
        // The outcome an interview result asked for is set only now (T-2479, D-22479); a rejected or cancelled
        // request leaves the submission's outcome as it was.
        if (request.postInterviewStatus) {
          await setPostInterviewStatus(tx, {
            submissionId: request.submission.id,
            to: request.postInterviewStatus,
            changedById: caller.id,
            note: approvedOutcomeNote(
              request.postInterviewStatus,
              request.statusChanges[0]?.note ?? null,
            ),
          });
        }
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
            nameOf,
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
