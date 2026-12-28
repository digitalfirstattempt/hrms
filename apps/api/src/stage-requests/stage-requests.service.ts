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
  isRejoinMove,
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
import { JOINED_MOVES } from '../common/joined-joining.js';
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
  assertRoundBehindMove,
  assertRejectionReason,
  assertStatusFits,
  changeStage,
} from '../submissions/change-stage.js';
import {
  assertMoveAllowed,
  loadStageNames,
  type StageNamer,
} from '../pipeline-config/pipeline-rules.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  assertClientFormForMove,
  takeClientFormForMove,
} from '../interviews/client-form-check.js';
import { closeInterviewOnMove } from '../submissions/interview-completed-move.js';
import { setPostInterviewStatus } from '../submissions/post-interview-status.js';
import {
  CANCELLED_BY_SELECTION,
  cancelComingRounds,
} from '../interviews/cancel-coming-rounds.js';
import { isResultTakenBackNote } from '../interviews/no-show-return.js';
import { STANDING_ROUND } from '../common/interview-outcome.js';
import {
  JOINING_CONFIRMER_CLIENT,
  MANAGER_DECIDED_REQUEST,
  NOT_JOINED_REQUEST,
  REJOIN_REQUEST,
  ONBOARDING_CLIENT,
  approvalFor,
  joiningConfirmerOf,
  onboardingDecidedClients,
  onboardingOwnedClients,
  stageApproverOf,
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
/** Asking for a move that is the caller's own to make (T-2516, D-22516). */
export const DECIDE_YOURSELF =
  'This move is yours to decide. Move the candidate yourself.';
/** The onboarding owner asking themselves (T-2363). */
export const CONFIRM_JOINED_YOURSELF =
  'You confirm Joined for this client. Move the candidate to Joined yourself.';
export const NOT_CLIENT_DECIDER =
  "Only the client's Manager or the Owner can approve or reject this request.";
/** Nobody approves or rejects what they asked for, whatever they decide otherwise (T-2516, D-22516). */
export const OWN_REQUEST =
  'You sent this request, so someone else decides it. Cancel it if you no longer need it.';
export const NOT_JOINED_DECIDER =
  "Only the client's onboarding owner or the Owner can confirm Joined.";
export const NOT_JOINED_OUTCOME_DECIDER =
  "Only the onboarding owner, the client's Manager or the Owner can decide a Not joined request.";
/** Dropped back to Joined for someone who had joined (T-2541, D-22541). */
export const NOT_REJOIN_DECIDER =
  "Only the onboarding owner, the client's Manager or the Owner can decide a request to move back to Joined.";

/** The brief submission of a request, plus who decides at its client (T-2363, T-2516) and whether it has a joining (T-2513). */
const REQUEST_SUBMISSION_SELECT = {
  ...SUBMISSION_BRIEF_SELECT,
  joining: { select: { id: true } },
  _count: JOINED_MOVES,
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
  requestedBy: { select: PERSON_SELECT },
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
  requestedBy: { id: string };
  submission: {
    joining: { id: string } | null;
    _count: { stageChanges: number };
    requirement: { client: Parameters<typeof approvalFor>[1] };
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

/** Whether the request moves a candidate who had joined from Dropped back to Joined (`isRejoinMove`, T-2541, D-22541). */
function asksRejoin(
  request: Pick<DecidableRequest, 'fromStage' | 'toStage'> & {
    submission: Pick<DecidableRequest['submission'], '_count'>;
  },
): boolean {
  return isRejoinMove(
    request.fromStage,
    request.toStage,
    request.submission._count.stageChanges > 0,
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
 * Who may approve or reject a request, read live from the client, whoever asked: the people `approvalFor` lets make the
 * move themselves. Joined (T-2363, D-22363): the client's effective onboarding owner; Not joined (a drop of a candidate
 * with a joining date who has not joined, T-2513, D-22513) or back to Joined after
 * a drop (T-2541, D-22541): that owner or the client's Manager; any other Selected or
 * Dropped (T-2516, D-22516) and a step back from Selected or Joined (T-2526, D-22523), or from Dropped after joining (T-2547, D-22547): the client's Manager. The Owner decides any. Never the requester.
 */
export function canDecideStageRequest(
  caller: Caller,
  request: DecidableRequest,
): boolean {
  return (
    request.requestedBy.id !== caller.id &&
    approvalFor(caller, request.submission.requirement.client, {
      from: request.fromStage,
      to: request.toStage,
      hasJoining: request.submission.joining !== null,
      hasJoined: request.submission._count.stageChanges > 0,
    }) === null
  );
}

/** The requests `canDecideStageRequest` lets the caller decide, as a `where` (T-2363, T-2513, T-2516). */
export function toDecideWhere(
  caller: Caller,
): Prisma.StageChangeRequestWhereInput {
  const notOwn = { requestedById: { not: caller.id } };
  if (isOwner(caller.role)) return notOwn;
  const decidedBy = (
    request: Prisma.StageChangeRequestWhereInput,
    client: Prisma.ClientWhereInput | null,
  ): Prisma.StageChangeRequestWhereInput[] =>
    client
      ? [{ AND: [request, { submission: { requirement: { client } } }] }]
      : [];
  return {
    ...notOwn,
    OR: [
      ...decidedBy(MANAGER_DECIDED_REQUEST, {
        agencyId: caller.agencyId,
        managerId: caller.id,
      }),
      ...decidedBy({ toStage: 'JOINED' }, onboardingOwnedClients(caller)),
      ...decidedBy(NOT_JOINED_REQUEST, onboardingDecidedClients(caller)),
      ...decidedBy(REJOIN_REQUEST, onboardingDecidedClients(caller)),
    ],
  };
}

/**
 * The one name shown as the person asked (`StageRequestResponse.approver`): the onboarding owner for Joined and Not
 * joined, the client's Manager for the rest, and for Not joined and back to Joined (T-2541) the Manager when the onboarding owner asked. Null = the Owner.
 */
function approverOf(row: RequestRow): { id: string; name: string } | null {
  const { client } = row.submission.requirement;
  const asked =
    asksNotJoined(row) || asksRejoin(row)
      ? [joiningConfirmerOf(client), stageApproverOf(client)]
      : row.toStage === 'JOINED'
        ? [joiningConfirmerOf(client)]
        : [stageApproverOf(client)];
  return asked.find((p) => p !== null && p.id !== row.requestedBy.id) ?? null;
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
    approver: approverOf(row),
    requestedBy,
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
 * Anyone who does not decide a move to Selected, Joined or Dropped, or a step back (T-2526), asks for it; `canDecideStageRequest` says who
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
      filters.push({ status: 'PENDING' }, toDecideWhere(caller));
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
   * must be in the caller's write scope (404 otherwise); 400 when the move is theirs to make (T-2516), for the stage it is already at or Joined before the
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
          select: { client: { select: ONBOARDING_CLIENT } },
        },
        joining: { select: { id: true } },
        _count: JOINED_MOVES,
        interviews: { where: STANDING_ROUND, select: { id: true }, take: 1 },
      },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage === dto.stage) {
      const nameOf = await loadStageNames(this.prisma, caller.agencyId);
      throw new BadRequestException(
        `This candidate is already at ${nameOf(dto.stage)}.`,
      );
    }
    const asks = approvalFor(caller, submission.requirement.client, {
      from: submission.stage,
      to: dto.stage,
      hasJoining: submission.joining !== null,
      hasJoined: submission._count.stageChanges > 0,
    });
    if (asks === null) {
      throw new BadRequestException(
        dto.stage === 'JOINED' &&
          !isRejoinMove(
            submission.stage,
            dto.stage,
            submission._count.stageChanges > 0,
          )
          ? CONFIRM_JOINED_YOURSELF
          : DECIDE_YOURSELF,
      );
    }
    await assertStatusFits(this.prisma, caller.agencyId, dto.stage, dto.status);
    assertDroppedOn(dto.stage, dto.droppedOn);
    await assertJoiningSet(this.prisma, submission.id, dto.stage);
    // A request books no round, so Interview scheduled needs one that stands (T-2526, D-22509).
    assertRoundBehindMove({
      from: submission.stage,
      to: dto.stage,
      books: false,
      hasInterviewRound: submission.interviews.length > 0,
    });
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
    // Told now, not to the approver later (T-2535, D-22533).
    await assertClientFormForMove(this.prisma, {
      submissionId: submission.id,
      from: submission.stage,
      to: dto.stage,
    });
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
   * on approval, when the candidate is no longer at the stage it was asked from. Approving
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
        request.requestedBy.id === caller.id
          ? OWN_REQUEST
          : asksRejoin(request)
            ? NOT_REJOIN_DECIDER
            : request.toStage === 'JOINED'
              ? NOT_JOINED_DECIDER
              : asksNotJoined(request)
                ? NOT_JOINED_OUTCOME_DECIDER
                : NOT_CLIENT_DECIDER,
      );
    }
    const candidate = request.submission.candidate.name;
    await this.settle(caller, request, to, note, async (tx) => {
      const nameOf = await loadStageNames(tx, caller.agencyId);
      if (to === 'APPROVED') {
        const current = await tx.submission.findUniqueOrThrow({
          where: { id: request.submission.id },
          select: {
            stage: true,
            interviews: {
              where: STANDING_ROUND,
              select: { id: true },
              take: 1,
            },
          },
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
        // Taking a result back, as the decider's own correction does, needs no round: it may be the one cancelled (T-2560).
        const resultTakenBack = isResultTakenBackNote(
          request.statusChanges[0]?.note ?? null,
        );
        if (!resultTakenBack) {
          assertRoundBehindMove({
            from: request.fromStage,
            to: request.toStage,
            books: false,
            hasInterviewRound: current.interviews.length > 0,
          });
        }
        // A rule tightened since the request was made applies to the approval too (T-836, D-662).
        await assertMoveAllowed(tx, {
          submissionId: request.submission.id,
          from: request.fromStage,
          to: request.toStage,
          note: request.statusChanges[0]?.note ?? null,
        });
        // The client form is due before a move past the interview, asked for or made directly (T-2535, D-22533).
        await takeClientFormForMove(tx, {
          submissionId: request.submission.id,
          from: request.fromStage,
          to: request.toStage,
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
        // A move by hand closes a round that is due, as the direct move does (T-2521, T-2536). One an interview result
        // asked for brings its own outcome below.
        if (!request.postInterviewStatus) {
          await closeInterviewOnMove(tx, {
            submissionId: request.submission.id,
            from: request.fromStage,
            to: request.toStage,
            status: request.toStatus,
            changedById: caller.id,
            note: request.statusChanges[0]?.note ?? null,
            now: new Date(),
            resultTakenBack,
          });
        }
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
          // As the direct move and a result of a decider do (T-2560); a drop cancels them in `changeStage`.
          if (request.toStage === 'SELECTED') {
            await cancelComingRounds(tx, {
              submissionId: request.submission.id,
              changedById: caller.id,
              why: CANCELLED_BY_SELECTION,
              note: request.statusChanges[0]?.note ?? null,
              now: new Date(),
            });
          }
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
