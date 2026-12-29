import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CANDIDATE_FIELDS_MAX,
  CUSTOM_STAGE_BASE,
  CLIENT_CUSTOM_FIELDS_MAX,
  APPLICATION_CALL_STATUS_NONE,
  clientFieldAnswerProblems,
  isApplicationCallStatus,
  clientFormDetailList,
  missingClientFormDetails,
  type ClientFormDetail,
  missingSubmissionFields,
  missingSubmissionFieldSentence,
  POST_INTERVIEW_NEEDS_APPROVAL,
  POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE,
  POST_INTERVIEW_STATUS_LABEL,
  canSeeLineupMoney,
  canSetPostInterviewStatus,
  SUBMISSION_STATUS_LABEL,
  type PostInterviewStatus,
  type Stage,
  type SubmissionOrigin,
} from '@fa/shared';
import { missingRequiredSentence } from '../custom-fields/custom-fields.js';
import {
  CLIENT_CUSTOM_FIELD_ORDER,
  CLIENT_CUSTOM_FIELD_SELECT,
} from '../clients/client-custom-field-select.js';
import {
  clientFieldAnswerSnapshots,
  clientFieldAnswersOf,
  clientFormChangeNote,
  mergedClientFieldAnswers,
  type ClientFieldAnswerSnapshot,
} from './client-field-answers.js';
import { padded } from '../assistant/assistant-tools.js';
import { fromDbDate } from '../common/date-only.js';
import { recordSensitiveListRead } from '../common/sensitive-read.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  candidateWriteScope,
  requirementScope,
  partnerSubmissionScope,
  submissionScope,
  joiningWorkScope,
  submissionMoveScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { LATEST_ROUND, STANDING_ROUND } from '../common/interview-outcome.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import { hiddenFromLead, notCovering } from '../common/vendor-row-lead.js';
import { positionOutcomeWhere } from '../requirements/position-counts.js';
import { indiaDay } from '../common/date-only.js';
import { joinedLockStands, joinedWhere } from './joined-lock.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { staffMailError } from '../mail/mail.service.js';
import { JOINED_MOVES } from '../common/joined-joining.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrescreeningService } from '../prescreening/prescreening.service.js';
import type { SubmissionPrescreenResponse } from '../prescreening/dto/prescreen.response.js';
import {
  assertMoveAllowed,
  loadStageNames,
} from '../pipeline-config/pipeline-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertDroppedOn,
  assertJoiningSet,
  assertOutcomeDecider,
  assertRejectionReason,
  assertRoundBehindMove,
  assertStatusFits,
  changeStage,
} from './change-stage.js';
import { EMAIL_TAKEN, birthColumn } from '../candidates/candidates.service.js';
import {
  CLIENT_FORM_CANDIDATE,
  clientFormRequired,
  takeClientFormForMove,
} from '../interviews/client-form-check.js';
import {
  interviewStart,
  interviewTime,
  scheduleRound,
} from '../interviews/schedule-round.js';
import {
  CUSTOM_STAGE_GONE,
  CUSTOM_STAGE_OTHER_STAGE,
  MOVED_MEANWHILE,
} from './stage-move.js';
import { CUSTOM_STAGE_NOT_FOUND } from '../pipeline-config/custom-stages.service.js';
import {
  JOINING_CONFIRMER_CLIENT,
  confirmsJoined,
  decidesStage,
  joiningConfirmerOf,
  stageApproverOf,
} from '../clients/onboarding-owner.js';
import { earlierPipelines, notifyReuse, reuseLogNote } from './reuse-notice.js';
import {
  assertInterestedContact,
  lastContactOutcome,
} from './interested-gate.js';
import { inAgency } from '../common/agency.js';
import {
  assertWithinSeatCap,
  assertWithinVendorCaps,
} from '../vendors/vendor-caps.js';
import {
  CLIENT_FORM_DROPPED,
  CLIENT_FORM_UNCHANGED,
  INTERVIEW_DETAILS_NEED_TIME,
  NO_CLIENT_FORM,
  NO_JOINING_DATE,
  NO_SUBMISSION,
} from './submission-messages.js';
import type { CreateSubmissionDto } from './dto/create-submission.dto.js';
import type { ListSubmissionsQuery } from './dto/list-submissions.query.js';
import type { ClientTrackerQuery } from './dto/client-tracker.query.js';
import type {
  ClientTrackerPage,
  ClientTrackerRow,
} from './dto/client-tracker.response.js';
import type {
  ClientFormDetailsDto,
  UpdateClientAnswersDto,
} from './dto/update-client-answers.dto.js';
import type { DuplicateCheckQuery } from './dto/duplicate-check.query.js';
import type { MoveSubmissionDto } from './dto/move-submission.dto.js';
import type { SetPostInterviewStatusDto } from './dto/set-post-interview-status.dto.js';
import type { LineupsQuery } from './dto/lineups.query.js';
import type { LineupPage, LineupRow } from './dto/lineups.response.js';
import type { SetLineupRemarkDto } from './dto/set-lineup-remark.dto.js';
import {
  assertManagerRemarkWriter,
  assertReferenceRemarkWriter,
  lineupReplacements,
  lineupsWhere,
  replacedJoiningIds,
  shapeLineupMoney,
  type LineupReplacement,
} from './lineups.js';
import {
  clientTrackerOrderBy,
  clientTrackerWhere,
  trackerFields,
} from './client-tracker.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { NO_SNAPSHOT } from '../invoices/expected-invoice.js';
import { overrideFor } from '../invoices/rate-snapshot.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import {
  IN_FORCE_INVOICE_LINE,
  billableJoiningIds,
  joiningAmountsOf,
  payoutIncentiveScope,
} from '../joinings/joinings.service.js';
import {
  earningsIncentive,
  INCENTIVE_EARNINGS_SELECT,
  incentivesStanding,
  type IncentiveForEarnings,
  type IncentivesStanding,
} from '../incentives/incentive-earnings.js';
import {
  expectedIncentivesOf,
  expectedMoneyOf,
  type ExpectedMoney,
} from '../incentives/incentive-expected.js';
import { slabJoiningIds } from '../incentives/slab-membership.js';
import {
  lineupFeeTotal,
  selectionFeesOf,
  type SelectionFee,
} from './lineup-selection-fees.js';
import { LIVE_INCENTIVE_STATUSES } from '../joinings/joining-payouts.js';
import type { SetPartnerCallStatusDto } from './dto/set-partner-call-status.dto.js';
import {
  NO_CALL_EXTRAS,
  carryPartnerCallStatus,
  PARTNER_CALL_FORBIDDEN,
  partnerCallLog,
  partnerCallPeople,
  partnerCallRights,
  setPartnerCallStatus,
  type PartnerCallExtras,
} from './partner-call-status.js';
import { partnerCandidateDetails } from './partner-candidate-details.js';
import {
  clientFormBasicsSelect,
  toClientFormBasics,
} from './client-form-basics.js';
import type { ClientFormBasicsResponse } from './dto/client-form-basics.response.js';
import { closeInterviewOnMove } from './interview-completed-move.js';
import {
  latestPostInterviewChanges,
  latestPostInterviewNotes,
  latestStageMoves,
  lineupDateOf,
  postInterviewStatusWhere,
  setPostInterviewStatus,
} from './post-interview-status.js';
import type { EditStageRemarkDto } from './dto/edit-stage-remark.dto.js';
import {
  DUPLICATE_OTHERS_SHOWN,
  type DuplicateCheckResponse,
} from './dto/duplicate-check.response.js';
import type {
  JoiningEmailPage,
  StageChangePage,
  EarlierAttemptPage,
  StageChangeResponse,
  StageRemarkEditPage,
  SubmissionCallChangePage,
  SubmissionPage,
  SubmissionResponse,
} from './dto/submission.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
/** The Lineups reader (T-2471): the payout scopes also read the reporting line. */
type LineupCaller = Pick<
  SessionUser,
  'id' | 'role' | 'agencyId' | 'reportsToId'
>;

export const NO_STAGE_CHANGE = 'That stage-log entry was not found.';
export const NO_CANDIDATE = 'Choose one of your candidates.';
export const NO_REQUIREMENT = 'Choose a requirement you work on.';
export const NOT_OPEN = 'This requirement is not open.';
export const NOT_APPROVED =
  'This requirement is not approved yet, so it cannot take submissions.';
export const CLIENT_ARCHIVED = 'This job’s client is archived.';
export const ALREADY_SUBMITTED =
  'This candidate is already in the pipeline for this requirement.';
/** A candidate who has joined somewhere cannot be put forward again while its replacement period runs (T-1646, FLOW-025; T-2055). */
export const CANDIDATE_JOINED =
  'This candidate has already joined, so they cannot be put forward again.';
/** How long the same job stays blocked after a candidate is dropped from it (T-1727, FLOW-023, D-1727). */
export const SAME_JOB_BLOCK_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Incentives of a Lineups page read at a time (`ownPayouts`). */
const OWN_PAYOUT_BATCH = 500;

/**
 * Finds the submission that still blocks putting a candidate forward on a job (any owner, the same
 * recruiter included): one that has not been dropped, or one dropped less than 30 days ago. The drop
 * is the stage-log row that moved it to DROPPED, so a later edit of the row (a remark) never extends
 * the block. A dropped row with no such log row (older data) falls back to its `updatedAt`.
 */
export function sameJobBlock(
  candidateId: string,
  requirementId: string,
  now = new Date(),
): Prisma.SubmissionWhereInput {
  const cutoff = new Date(now.getTime() - SAME_JOB_BLOCK_DAYS * DAY_MS);
  return {
    candidateId,
    requirementId,
    OR: [
      { stage: { not: 'DROPPED' } },
      {
        stage: 'DROPPED',
        stageChanges: {
          some: { toStage: 'DROPPED', createdAt: { gt: cutoff } },
        },
      },
      {
        stage: 'DROPPED',
        stageChanges: { none: { toStage: 'DROPPED' } },
        updatedAt: { gt: cutoff },
      },
    ],
  };
}
export { MOVED_MEANWHILE, NO_JOINING_DATE };

const PERSON = { select: { id: true, name: true } } as const;
/** A custom stage as a submission or a stage-log row names it (T-2456, D-22456). */
const CUSTOM_STAGE_REF = { select: { id: true, label: true } } as const;

/** The fields of `SubmissionResponse`, plus the latest stage-log row for `stageSince`. */
const SUBMISSION_SELECT = {
  ...SUBMISSION_BRIEF_SELECT,
  // The vendor the candidate came from, for the Partner applications tab (T-2359); the brief select stays vendor-free.
  candidate: {
    select: {
      ...SUBMISSION_BRIEF_SELECT.candidate.select,
      vendor: { select: { id: true, code: true, name: true } },
      // Read for `missingCandidateDetails` only; `toResponse` leaves them out.
      ...CLIENT_FORM_CANDIDATE,
    },
  },
  // The brief requirement, plus who confirms Joined at its client (T-2363, D-22363); `toResponse` keeps the brief.
  requirement: {
    select: {
      ...SUBMISSION_BRIEF_SELECT.requirement.select,
      client: {
        select: {
          ...SUBMISSION_BRIEF_SELECT.requirement.select.client.select,
          ...JOINING_CONFIRMER_CLIENT,
          // The live form fields Fill client form asks (T-2465); `toResponse` returns them as `clientFields`.
          submissionCustomFields: {
            where: { archivedAt: null },
            select: CLIENT_CUSTOM_FIELD_SELECT,
            orderBy: CLIENT_CUSTOM_FIELD_ORDER,
            take: CLIENT_CUSTOM_FIELDS_MAX,
          },
        },
      },
    },
  },
  status: true,
  postInterviewStatus: true,
  customStage: CUSTOM_STAGE_REF,
  createdAt: true,
  owner: PERSON,
  // A partner application's call status and when it was picked (T-2474, D-22474). Who set it and who picked it are
  // read apart (`partnerCallPeople`): two more user relations here ran the API typecheck out of heap.
  callStatus: true,
  callStatusAt: true,
  pickedAt: true,
  rejectionReason: { select: { id: true, label: true } },
  clientFieldAnswers: true,
  // Whether a drop is Not joined (T-2513): the move dialog asks the day and names who decides.
  joining: { select: { joiningDate: true } },
  // Whether Dropped back to Joined corrects a drop after joining (T-2541).
  _count: JOINED_MOVES,
  stageChanges: {
    select: { createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
  // Any round that stands (T-2509): a move to Interview scheduled must book one when there is none.
  interviews: { where: STANDING_ROUND, select: { id: true }, take: 1 },
  // At most one request is PENDING per submission (partial unique index, T-800, D-133).
  stageRequests: {
    where: { status: 'PENDING' },
    select: {
      id: true,
      toStage: true,
      toStatus: true,
      createdAt: true,
      requestedBy: PERSON,
    },
    take: 1,
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionRow = Prisma.SubmissionGetPayload<{
  select: typeof SUBMISSION_SELECT;
}>;

/**
 * The ids of the rows (one page, already read in scope) the caller may move or edit (T-2513): those in
 * `submissionWriteScope`, the scope every write looks a row up in. A row the vendor's Manager reads through the partner tab's
 * scope, or one read through a wider record scope, is not among them (D-22494, D-591).
 */
async function movableIds(
  db: Pick<Prisma.TransactionClient, 'submission'>,
  caller: Caller,
  rows: Pick<SubmissionRow, 'id'>[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const found = await db.submission.findMany({
    where: {
      AND: [
        { id: { in: rows.map((row) => row.id) } },
        submissionWriteScope(caller),
        LIVE_SUBMISSION,
      ],
    },
    select: { id: true },
  });
  return new Set(found.map((row) => row.id));
}

function toResponse(
  caller: Caller,
  row: SubmissionRow,
  postInterviewNote: string | null,
  canMove: boolean,
  call: PartnerCallExtras = NO_CALL_EXTRAS,
): SubmissionResponse {
  const {
    stageChanges,
    stageRequests,
    interviews,
    createdAt,
    requirement,
    clientFieldAnswers,
    callStatus,
    callStatusAt,
    pickedAt,
    joining,
    _count,
    candidate: {
      email,
      education,
      experienceMonths,
      dateOfBirth,
      ...candidate
    },
    ...fields
  } = row;
  const { client } = requirement;
  const pending = stageRequests[0];
  // Every submission gets a log row when it is created, so the fallback is only for old rows.
  const since = stageChanges[0]?.createdAt ?? createdAt;
  return {
    ...fields,
    candidate,
    postInterviewNote,
    requirement: {
      id: requirement.id,
      code: requirement.code,
      title: requirement.title,
      client: { id: client.id, name: client.name },
    },
    joiningConfirmer: joiningConfirmerOf(client),
    confirmsJoined: confirmsJoined(caller, client),
    stageApprover: stageApproverOf(client),
    decidesStage: decidesStage(caller, client),
    canMove,
    joiningDate: fromDbDate(joining?.joiningDate ?? null),
    hasJoined: _count.stageChanges > 0,
    clientFieldAnswers: clientFieldAnswersOf(clientFieldAnswers),
    clientFields: client.submissionCustomFields,
    missingCandidateDetails: missingClientFormDetails({
      email,
      education,
      experienceMonths,
      dateOfBirth,
    }),
    stageSince: since.toISOString(),
    createdAt: createdAt.toISOString(),
    hasInterviewRound: interviews.length > 0,
    pendingRequest: pending
      ? { ...pending, createdAt: pending.createdAt.toISOString() }
      : null,
    // The CHECK keeps the column to the four call statuses; the guard only narrows the enum type.
    callStatus:
      callStatus != null && isApplicationCallStatus(callStatus)
        ? callStatus
        : null,
    callStatusAt: callStatusAt ? callStatusAt.toISOString() : null,
    callStatusBy: call.people?.callStatusBy ?? null,
    pickedBy: call.people?.pickedBy ?? null,
    pickedAt: pickedAt ? pickedAt.toISOString() : null,
    canLogCall: call.canLogCall,
  };
}

/**
 * A client tracker row (T-2465): the candidate as the client form asks for them, the job and its client, who aligned,
 * the vendor, the stage with its statuses and the latest round (T-2492).
 */
export const TRACKER_SELECT = {
  id: true,
  stage: true,
  status: true,
  postInterviewStatus: true,
  createdAt: true,
  clientFieldAnswers: true,
  clientFormFilledAt: true,
  candidate: {
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      email: true,
      education: true,
      experienceMonths: true,
      dateOfBirth: true,
      vendor: { select: { id: true, name: true } },
    },
  },
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      client: { select: { id: true, name: true } },
    },
  },
  owner: PERSON,
  // The latest round, past or upcoming; a cancelled booking never took place (T-2492, D-22492).
  interviews: LATEST_ROUND,
} satisfies Prisma.SubmissionSelect;

type TrackerRow = Prisma.SubmissionGetPayload<{
  select: typeof TRACKER_SELECT;
}>;

/** One tracker row; the latest round is upcoming only while it is still scheduled and has not started by `now` (`interviewStart`: a day-only round is upcoming all day, T-2492, T-2507). */
export function toTrackerRow(row: TrackerRow, now: Date): ClientTrackerRow {
  const { vendor, dateOfBirth, ...candidate } = row.candidate;
  const round = row.interviews[0];
  return {
    id: row.id,
    stage: row.stage,
    status: row.status,
    postInterviewStatus: row.postInterviewStatus,
    createdAt: row.createdAt.toISOString(),
    clientFormFilled:
      (row.clientFieldAnswers !== null || row.clientFormFilledAt !== null) &&
      missingClientFormDetails(row.candidate).length === 0,
    clientFormFilledAt: row.clientFormFilledAt?.toISOString() ?? null,
    candidate: { ...candidate, dateOfBirth: fromDbDate(dateOfBirth) },
    requirement: row.requirement,
    owner: row.owner,
    vendor,
    interviewAt: round ? round.scheduledAt.toISOString() : null,
    interviewTimeSet: round?.timeSet ?? true,
    interviewUpcoming:
      round !== undefined &&
      round.status === 'SCHEDULED' &&
      interviewStart(round).getTime() >= now.getTime(),
    clientFieldAnswers: clientFieldAnswersOf(row.clientFieldAnswers),
  };
}

/** A Lineups row (T-2471): the candidate, job, reference, outcome, joining and both remarks. Money is read apart. */
const LINEUP_SELECT = {
  id: true,
  stage: true,
  status: true,
  postInterviewStatus: true,
  updatedAt: true,
  referenceRemark: true,
  vendorRemark: true,
  managerRemark: true,
  owner: PERSON,
  candidate: {
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      currentLocation: true,
      vendor: { select: { id: true, name: true } },
    },
  },
  requirement: {
    select: {
      id: true,
      code: true,
      title: true,
      // The job's payment days, what says they are in force (`overrideFor`), and the client's credit days: every reader of
      // the job (D-22475 line 8). The fee columns stay on the server.
      approvalStatus: true,
      commercialStatus: true,
      feeCtcBasis: true,
      feeSlabs: true,
      paymentTermsDays: true,
      client: { select: { id: true, name: true, creditDays: true } },
    },
  },
  joining: {
    select: {
      id: true,
      joiningDate: true,
      employeeCode: true,
      lastWorkingDay: true,
      rateSnapshotAt: true,
      rateFeeSlabs: true,
      ratePaymentTermsDays: true,
    },
  },
  interviews: LATEST_ROUND,
} satisfies Prisma.SubmissionSelect;

type LineupRead = Prisma.SubmissionGetPayload<{
  select: typeof LINEUP_SELECT;
}>;

/** One Lineups row without its money (`shapeLineupMoney` adds it) or its Date (`lineupDate`, read apart). */
export function toLineupRow(
  row: LineupRead,
  note: string | null,
): Omit<
  LineupRow,
  | 'payoutPaise'
  | 'paymentTermsDays'
  | 'dueOn'
  | 'dueInDays'
  | 'payoutBucket'
  | 'replacement'
  | 'inMonthlySlab'
  | keyof ExpectedMoney
  | 'lineupDate'
> {
  const { vendor, ...candidate } = row.candidate;
  const { requirement } = row;
  const round = row.interviews[0];
  return {
    id: row.id,
    interviewAt: round ? round.scheduledAt.toISOString() : null,
    interviewTimeSet: round?.timeSet ?? true,
    updatedAt: row.updatedAt.toISOString(),
    candidate,
    requirement: {
      id: requirement.id,
      code: requirement.code,
      title: requirement.title,
      client: { id: requirement.client.id, name: requirement.client.name },
    },
    owner: row.owner,
    vendor,
    stage: row.stage,
    status: row.status,
    postInterviewStatus: row.postInterviewStatus,
    postInterviewNote: note,
    joiningDate: row.joining ? fromDbDate(row.joining.joiningDate) : null,
    employeeCode: row.joining?.employeeCode ?? null,
    lastWorkingDay: fromDbDate(row.joining?.lastWorkingDay ?? null),
    referenceRemark: row.referenceRemark,
    vendorRemark: row.vendorRemark,
    managerRemark: row.managerRemark,
  };
}

/** Vendor-sent submissions (the candidate came from a vendor, T-2338) or staff ones (T-2339, D-22339). */
function originFilter(origin: SubmissionOrigin): Prisma.SubmissionWhereInput {
  return origin === 'VENDOR'
    ? { candidate: { vendorId: { not: null } } }
    : { candidate: { vendorId: null } };
}

/** The stages with nothing left to call about (T-2530): "Not called yet" on Partner applications leaves them out. */
const FINISHED_STAGES = [
  'JOINED',
  'DROPPED',
] as const satisfies readonly Stage[];

/** `code` of the 400 for a candidate that lacks a detail the agency or the client asks for before a submission. */
export const CANDIDATE_INCOMPLETE = 'CANDIDATE_INCOMPLETE';

function candidateIncomplete(message: string): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message,
    error: 'Bad Request',
    code: CANDIDATE_INCOMPLETE,
  });
}

/**
 * The candidate pipeline (T-304, D-032). A submission is one candidate put forward for one
 * requirement; its `stage` is the candidate's place in the pipeline for that job. Every stage
 * change writes a `submission_stage_changes` row in the same transaction.
 */
@Injectable()
export class SubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prescreening: PrescreeningService,
    private readonly revisions: FeeRevisionsService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: ListSubmissionsQuery,
  ): Promise<SubmissionPage> {
    // Partner tab: the Owner, row and job recruiters, the vendor's or client's Manager (T-2359, D-22486). The board's source
    // filter (`pipeline`) keeps the board's own scope, so it can only take rows away (T-2508, D-22508d).
    const partnerTab =
      query.origin === 'VENDOR' && !query.pipeline && !query.needsJoining;
    const filters: Prisma.SubmissionWhereInput[] = [
      partnerTab ? partnerSubmissionScope(caller) : submissionScope(caller),
      LIVE_SUBMISSION,
    ];
    if (query.needsJoining) {
      // The rows `JoiningsService.create` accepts, no wider: the extra reach of an onboarding owner is for these only.
      filters[0] = joiningWorkScope(caller);
      filters.push({ stage: 'SELECTED', joining: { is: null } });
    }
    if (query.stage) filters.push({ stage: query.stage });
    if (query.status) filters.push({ status: query.status });
    if (query.postInterviewStatus) {
      filters.push(postInterviewStatusWhere(query.postInterviewStatus));
    }
    if (query.customStageId)
      filters.push({
        customStageId:
          query.customStageId === CUSTOM_STAGE_BASE
            ? null
            : query.customStageId,
      });
    if (query.candidateId) filters.push({ candidateId: query.candidateId });
    if (query.clientId)
      filters.push({ requirement: { clientId: query.clientId } });
    if (query.requirementId)
      filters.push({ requirementId: query.requirementId });
    // A position count's bucket (T-2493, D-22493): the counts' own rule, so with `requirementId` the total is the count.
    if (query.outcome) filters.push(positionOutcomeWhere(query.outcome));
    if (query.origin) filters.push(originFilter(query.origin));
    // The call status belongs to partner applications only (T-2474).
    const callStatus = partnerTab ? query.callStatus : undefined;
    if (callStatus === APPLICATION_CALL_STATUS_NONE) {
      filters.push({ callStatus: null });
      // Nobody has to call a finished row, so it is left out unless its stage is asked for (T-2530). This total is
      // the sidebar badge.
      if (!query.stage)
        filters.push({ stage: { notIn: [...FINISHED_STAGES] } });
    } else if (callStatus) {
      filters.push({ callStatus });
    }
    if (query.q) filters.push(submissionSearch(query.q));
    const where: Prisma.SubmissionWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where,
        select: SUBMISSION_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submission.count({ where }),
    ]);
    const items = await this.respond(caller, rows);
    // Partner applications show the candidate's profile (T-2481): one more read bounded by the page, on that tab only.
    if (partnerTab) {
      const details = await partnerCandidateDetails(this.prisma, caller, rows);
      return {
        items: items.map((item) => ({
          ...item,
          partnerCandidate: details.get(item.id) ?? null,
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    }
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async findOne(caller: Caller, id: string): Promise<SubmissionResponse> {
    return this.respondOne(caller, await this.readable(caller, id));
  }

  private async respondOne(
    caller: Caller,
    row: SubmissionRow,
  ): Promise<SubmissionResponse> {
    const [response] = await this.respond(caller, [row]);
    if (!response) throw new NotFoundException(NO_SUBMISSION);
    return response;
  }

  /** Rows read in scope as responses: the latest post-interview note, whether the caller may log a call (T-2474) and move it (T-2513). */
  private async respond(
    caller: Caller,
    rows: SubmissionRow[],
  ): Promise<SubmissionResponse[]> {
    const [postNotes, callRights, callPeople, movable] = await Promise.all([
      latestPostInterviewNotes(this.prisma, rows),
      partnerCallRights(this.prisma, caller, rows),
      partnerCallPeople(this.prisma, rows),
      movableIds(this.prisma, caller, rows),
    ]);
    return rows.map((row) =>
      toResponse(
        caller,
        row,
        postNotes.get(row.id) ?? null,
        movable.has(row.id),
        {
          canLogCall: callRights.has(row.id),
          people: callPeople.get(row.id),
        },
      ),
    );
  }

  /**
   * Logs a call on a partner application (T-2474, D-22474, D-22472 pattern). The row is looked up in the partner tab's
   * scope (`partnerSubmissionScope` and vendor origin, 404 outside it, a staff submission included; a TL's team and a
   * wider record scope do not reach it, T-2486, D-22486); then only its owner, a person on its requirement, the Owner or
   * a Manager may log (403). The same status again changes nothing.
   */
  async setCallStatus(
    caller: Caller,
    id: string,
    dto: SetPartnerCallStatusDto,
  ): Promise<SubmissionResponse> {
    const row = await this.partnerRow(caller, id);
    const rights = await partnerCallRights(this.prisma, caller, [row]);
    if (!rights.has(id)) throw new ForbiddenException(PARTNER_CALL_FORBIDDEN);
    await setPartnerCallStatus(this.prisma, {
      submissionId: id,
      candidateId: row.candidate.id,
      agencyId: caller.agencyId,
      to: dto.status,
      changedById: caller.id,
      note: dto.note ?? null,
    });
    const [response] = await this.respond(caller, [
      await this.partnerRow(caller, id),
    ]);
    if (!response) throw new NotFoundException(NO_SUBMISSION);
    return response;
  }

  /** The calls logged on a partner application in the partner tab's scope (T-2474), newest first. */
  async callLog(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<SubmissionCallChangePage> {
    await this.partnerRow(caller, id);
    return partnerCallLog(this.prisma, id, query);
  }

  /** A live vendor-sent submission in the caller's `partnerSubmissionScope` (T-2474), else 404. */
  private async partnerRow(caller: Caller, id: string): Promise<SubmissionRow> {
    const row = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id },
          partnerSubmissionScope(caller),
          originFilter('VENDOR'),
          LIVE_SUBMISSION,
        ],
      },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw new NotFoundException(NO_SUBMISSION);
    return row;
  }

  /**
   * `GET /submissions/client-tracker` (T-2465, T-2492): every live submission in the caller's `submissionScope` (a
   * Recruiter their own), of one client when `clientId` is given, else of every client in scope. Each row has the
   * candidate's contact details, the job and its client, who aligned them, the vendor, the stage with its statuses, the
   * latest round and the stored client form answers with when they were filled; the client's live form fields come only
   * with a client. Filters and order: `client-tracker.ts` (T-2503), newest put forward first by default. A page with
   * rows writes one `CLIENT_TRACKER` list read (the contact details of many candidates, D-22465a).
   */
  async clientTracker(
    caller: Caller,
    query: ClientTrackerQuery,
  ): Promise<ClientTrackerPage> {
    const where = clientTrackerWhere(caller, query);
    const now = new Date();
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where,
        select: TRACKER_SELECT,
        orderBy: clientTrackerOrderBy(query.sort),
        ...pageArgs(query),
      }),
      this.prisma.submission.count({ where }),
    ]);
    // The client's live form fields name the answer columns: only with a client, and only for a caller who works with
    // it (rows in scope).
    const fields =
      query.clientId && total > 0
        ? await trackerFields(this.prisma, caller, query.clientId)
        : [];
    if (rows.length > 0) {
      await recordSensitiveListRead(
        this.prisma,
        caller.id,
        'CLIENT_TRACKER',
        rows.length,
        query,
      );
    }
    return {
      fields,
      items: rows.map((row) => toTrackerRow(row, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * `GET /submissions/lineups` (T-2471, D-22475 lines 6 and 11): the rows after the interview in the caller's
   * `submissionScope` (`lineupsWhere`), most recently changed first. Every reader gets the joining's DOJ, emp ID and
   * LWD, both remarks, their own payout (the live incentives in `payoutIncentiveScope`) with where it stands and its due day
   * and the days left, by the rule of My incentives (T-2496, T-2508), the payment days, the Replacement label (no money, D-22496) and the row's Date
   * (`latestPostInterviewChanges`, else `latestStageMoves`: the latest move into the current stage); the Owner
   * and Managers also get the client fee, the vendor payout and Billed (`joiningAmountsOf`, T-2464),
   * the replacement terms (`lineupReplacements`, T-2515), Billable (`billableJoiningIds`, T-2484) and the fee total over the whole filter, billable placements only
   * (`lineupFeeTotal`, capped at `FEE_TOTAL_CAP`; over it no total and `clientFeeTotalCapped`, T-2480, T-2484). A row
   * of a client billed per selection takes its fee and Billable from the selection (`selectionFeesOf`, T-2505, D-22505),
   * with or without a joining. The payout is null when the joining has no live incentive (T-2484); `inMonthlySlab`
   * (`slabJoiningIds`, T-2505) says when a monthly slab counts it instead, and the `expected...` fields
   * (`expectedIncentivesOf`, T-2514) what the raise will write later, apart from the raised payout. Every per-row money read is bounded by the
   * page's ids.
   */
  async lineups(
    caller: LineupCaller,
    query: LineupsQuery,
    now: Date = new Date(),
  ): Promise<LineupPage> {
    const where = lineupsWhere(caller, query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where,
        select: LINEUP_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submission.count({ where }),
    ]);
    const joiningIds = rows.flatMap((row) =>
      row.joining ? [row.joining.id] : [],
    );
    const money = canSeeLineupMoney(caller.role);
    const today = indiaDay(now);
    const defaultDueDays = await this.settings.get(
      'invoices.defaultDueDays',
      caller.agencyId,
    );
    const [
      outcomes,
      moves,
      amounts,
      sums,
      billed,
      replaced,
      billable,
      selectionFees,
      slabs,
      expected,
      replacements,
      feeTotal,
    ] = await Promise.all([
      latestPostInterviewChanges(this.prisma, rows),
      latestStageMoves(this.prisma, rows),
      money
        ? joiningAmountsOf(
            this.prisma,
            this.revisions,
            caller,
            joiningIds,
            defaultDueDays,
          )
        : Promise.resolve(null),
      // Every role's payout comes from here, so a joining with no live incentive is null, not 0 (T-2484).
      this.ownPayouts(caller, joiningIds, today),
      money ? this.billedOf(rows) : Promise.resolve(new Set<string>()),
      // A label for every role, no money (D-22496).
      replacedJoiningIds(this.prisma, joiningIds),
      money
        ? billableJoiningIds(this.prisma, joiningIds)
        : Promise.resolve(new Set<string>()),
      money
        ? selectionFeesOf(
            this.prisma,
            this.revisions,
            rows.map((row) => row.id),
          )
        : Promise.resolve(new Map<string, SelectionFee>()),
      // A label for every role, no amount (T-2505).
      slabJoiningIds(this.prisma, caller, joiningIds, now),
      // What is not raised yet, for every role in its own payout scope (T-2514).
      expectedIncentivesOf(
        this.prisma,
        this.revisions,
        caller,
        joiningIds,
        now,
      ),
      // The replacement period and the candidate replaced, as on Joinings, with the money (T-2515).
      money
        ? lineupReplacements(
            this.prisma,
            rows.map((row) => row.id),
          )
        : Promise.resolve(new Map<string, LineupReplacement>()),
      // The fee total runs over the whole filter, not only this page (T-2471), billable placements only (T-2484).
      money
        ? lineupFeeTotal(this.prisma, this.revisions, caller, where)
        : Promise.resolve(null),
    ]);
    const items = rows.map((row): LineupRow => {
      const jid = row.joining?.id ?? null;
      const a = jid ? amounts?.get(jid) : undefined;
      const own = jid ? sums.get(jid) : undefined;
      const outcome = outcomes.get(row.id);
      const selection = selectionFees.get(row.id);
      return {
        ...toLineupRow(row, outcome?.note ?? null),
        lineupDate: lineupDateOf(outcome?.at, moves.get(row.id)),
        ...shapeLineupMoney(caller.role, {
          hasJoining: jid !== null,
          incentivePaise: own?.amountPaise ?? null,
          payoutBucket: own?.bucket ?? null,
          dueOn: own?.dueOn ?? null,
          today,
          paymentTermsDays: overrideFor(
            row.joining ?? NO_SNAPSHOT,
            row.requirement,
          ).paymentTermsDays,
          clientCreditDays: row.requirement.client.creditDays,
          defaultDueDays,
          clientFeePaise: selection
            ? selection.feePaise
            : (a?.clientFeePaise ?? null),
          vendorPayout:
            a && a.vendorPayoutPaise !== null
              ? { amountPaise: a.vendorPayoutPaise, adjustmentPaise: 0 }
              : null,
          billed: billed.has(row.id),
          replacement: jid !== null && replaced.has(jid),
          terms: replacements.get(row.id),
          inMonthlySlab: jid !== null && slabs.has(jid),
          expected: expectedMoneyOf(jid ? expected.get(jid) : undefined),
          billable: selection
            ? selection.billable
            : jid !== null && billable.has(jid),
        }),
      };
    });
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      ...(feeTotal === null
        ? {}
        : feeTotal.capped
          ? { clientFeeTotalCapped: true }
          : {
              clientFeeTotalPaise: feeTotal.clientFeePaise,
              clientFeeTotalCapped: false,
            }),
    };
  }

  /**
   * The live incentives of these joinings in the caller's payout scope as one line per joining (T-2471: own payout), by
   * `incentivesStanding`, the rule of My incentives' figures (T-2508, D-22508c): one that waits for the client is Expected
   * with no due day, whatever day is stored on it. Read in id batches, bounded by the page's joinings.
   */
  private async ownPayouts(
    caller: LineupCaller,
    joiningIds: readonly string[],
    today: string,
  ): Promise<Map<string, IncentivesStanding>> {
    if (joiningIds.length === 0) return new Map();
    const byJoining = new Map<string, IncentiveForEarnings[]>();
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.incentive.findMany({
        where: {
          AND: [
            { joiningId: { in: [...joiningIds] } },
            { status: { in: [...LIVE_INCENTIVE_STATUSES] } },
            payoutIncentiveScope(caller),
          ],
        },
        select: { ...INCENTIVE_EARNINGS_SELECT, joiningId: true },
        orderBy: { id: 'asc' },
        take: OWN_PAYOUT_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) {
        if (row.joiningId === null) continue;
        const list = byJoining.get(row.joiningId) ?? [];
        list.push(earningsIncentive(row));
        byJoining.set(row.joiningId, list);
      }
      if (rows.length < OWN_PAYOUT_BATCH) break;
      cursor = rows[rows.length - 1].id;
    }
    return new Map(
      [...byJoining].map(([id, list]) => [id, incentivesStanding(list, today)]),
    );
  }

  /**
   * The submission ids of these rows that are billed (T-2471, D-22475 line 6): an invoice line in force on the
   * selection or on its joining. At most one line is in force per submission and per joining (partial unique index).
   */
  private async billedOf(rows: readonly LineupRead[]): Promise<Set<string>> {
    if (rows.length === 0) return new Set();
    const bySubmission = new Map<string, string>();
    for (const row of rows) {
      if (row.joining) bySubmission.set(row.joining.id, row.id);
    }
    const lines = await this.prisma.invoiceLine.findMany({
      where: {
        AND: [
          IN_FORCE_INVOICE_LINE,
          {
            OR: [
              { submissionId: { in: rows.map((row) => row.id) } },
              { joiningId: { in: [...bySubmission.keys()] } },
            ],
          },
        ],
      },
      select: { submissionId: true, joiningId: true },
      take: rows.length * 2,
    });
    const billed = new Set<string>();
    for (const line of lines) {
      if (line.submissionId) billed.add(line.submissionId);
      const viaJoining = line.joiningId
        ? bySubmission.get(line.joiningId)
        : undefined;
      if (viaJoining) billed.add(viaJoining);
    }
    return billed;
  }

  /**
   * `PATCH /submissions/:id/reference-remark` (T-2471): the Lineups remark by reference. Held to
   * `submissionWriteScope` (404 outside it); only the submission's owner may write it (403), so a TL or Manager who
   * can edit the row still cannot. Trimmed; null clears it.
   */
  async setReferenceRemark(
    caller: Caller,
    id: string,
    dto: SetLineupRemarkDto,
  ): Promise<SubmissionResponse> {
    const current = await this.visible(caller, id, true);
    assertReferenceRemarkWriter(caller, current.owner.id);
    await this.prisma.submission.update({
      where: { id },
      data: { referenceRemark: dto.remark ?? null },
    });
    return this.findOne(caller, id);
  }

  /**
   * `PATCH /submissions/:id/manager-remark` (T-2471): the Lineups remark by manager, Owner and Managers only (403 for
   * anyone else, also checked here behind `@Roles`). Held to `submissionWriteScope` (a Manager their clients' rows; 404
   * outside it). Trimmed; null clears it.
   */
  async setManagerRemark(
    caller: Caller,
    id: string,
    dto: SetLineupRemarkDto,
  ): Promise<SubmissionResponse> {
    assertManagerRemarkWriter(caller);
    await this.visible(caller, id, true);
    await this.prisma.submission.update({
      where: { id },
      data: { managerRemark: dto.remark ?? null },
    });
    return this.findOne(caller, id);
  }

  /**
   * `GET /submissions/:id/client-answers` (T-2564, D-22564): the candidate's details the client form is filled from. Held
   * to `submissionWriteScope` like the save below (404 outside it), so whoever may fill the form reads them, a person who
   * may not open the candidate included, and nobody else does.
   */
  async clientFormBasics(
    caller: Caller,
    id: string,
  ): Promise<ClientFormBasicsResponse> {
    const row = await this.prisma.submission.findFirst({
      where: { AND: [{ id }, submissionWriteScope(caller), LIVE_SUBMISSION] },
      select: { candidate: { select: clientFormBasicsSelect(caller.role) } },
    });
    if (!row) throw new NotFoundException(NO_SUBMISSION);
    return toClientFormBasics(row.candidate);
  }

  /**
   * `PATCH /submissions/:id/client-answers` (T-2465): fills or corrects the client form after the candidate was put
   * forward. Held to `submissionWriteScope` (404 outside it); a dropped candidate (400) and a client with no live fields
   * and no blank candidate detail (400) are refused. The candidate details it sends fill blank ones only (T-2540). The answers are checked like `POST /submissions` (400 `CLIENT_FIELDS_MISSING` /
   * `CLIENT_FIELDS_INVALID`) and replace the stored ones, keeping answers to fields archived since; the candidate's note
   * log gets who changed which answer from what to what, in the same transaction. The same answers again are a 400.
   */
  async updateClientAnswers(
    caller: Caller,
    id: string,
    dto: UpdateClientAnswersDto,
  ): Promise<SubmissionResponse> {
    const current = await this.visible(caller, id, true);
    if (current.stage === 'DROPPED') {
      throw new BadRequestException(CLIENT_FORM_DROPPED);
    }
    try {
      await this.prisma.$transaction((tx) =>
        this.writeClientForm(tx, caller, current, dto),
      );
    } catch (error) {
      // Two people gave two candidates the same email at once: the unique index holds one back.
      if (isUniqueViolation(error)) throw new ConflictException(EMAIL_TAKEN);
      throw error;
    }
    return this.findOne(caller, id);
  }

  /** The write of `updateClientAnswers`, in its transaction. */
  private async writeClientForm(
    tx: Prisma.TransactionClient,
    caller: Caller,
    current: Pick<SubmissionRow, 'id' | 'requirement'>,
    dto: UpdateClientAnswersDto,
  ): Promise<void> {
    const { id } = current;
    // Row locks, the submission first and then its candidate, as a partner call and a merge take them (T-2542aa,
    // D-22542a). The candidate is the one the submission has now: a merge may have moved it to another record meanwhile.
    const [locked] = await tx.$queryRaw<{ candidateId: string }[]>`
      SELECT "candidateId" FROM "submissions" WHERE "id" = ${id} FOR UPDATE`;
    if (!locked) throw new NotFoundException(NO_SUBMISSION);
    const { candidateId } = locked;
    // So a detail someone else gives meanwhile is seen as given and kept.
    await tx.$queryRaw`
      SELECT "id" FROM "candidates" WHERE "id" = ${candidateId} FOR UPDATE`;
    const fields = await this.clientFields(tx, current.requirement.id);
    // Re-read under the transaction so a change made meanwhile is the one compared and kept.
    const row = await tx.submission.findUniqueOrThrow({
      where: { id },
      select: {
        clientFieldAnswers: true,
        candidate: { select: CLIENT_FORM_CANDIDATE },
      },
    });
    const missing = missingClientFormDetails(row.candidate);
    if (fields.length === 0 && missing.length === 0) {
      throw new BadRequestException(NO_CLIENT_FORM);
    }
    const given = await this.fillCandidateDetails(
      tx,
      caller.agencyId,
      candidateId,
      missing,
      dto.candidateDetails ?? {},
    );
    const before = clientFieldAnswersOf(row.clientFieldAnswers);
    const fresh = clientFieldAnswerSnapshots(fields, dto.clientFieldAnswers);
    const after = mergedClientFieldAnswers(fields, fresh ?? [], before);
    const job = `${padded('REQ', current.requirement.code)} ${current.requirement.title}`;
    const note = [
      clientFormChangeNote(job, before, after),
      given.length > 0
        ? `Added from the client form for ${job}: ${clientFormDetailList(given)}.`
        : null,
    ]
      .filter(Boolean)
      .join(' ');
    if (!note) throw new BadRequestException(CLIENT_FORM_UNCHANGED);
    // With no question to answer the form is filled once the candidate's details are all there.
    const filled =
      after.length > 0 ||
      (fields.length === 0 && given.length === missing.length);
    await tx.submission.update({
      where: { id },
      data: {
        clientFieldAnswers:
          after.length > 0 ? after.map((a) => ({ ...a })) : Prisma.DbNull,
        clientFormFilledAt: filled ? new Date() : null,
      },
    });
    await tx.candidateNote.create({
      data: {
        candidateId,
        authorId: caller.id,
        body: note,
      },
    });
  }

  /**
   * Puts the client form's details on the candidate (T-2540, D-22533): only those in `missing`, so whoever may fill the
   * form, a recruiter without write access to the candidate included, adds a blank detail and never changes one. An email
   * another candidate of the agency has is a 409. Returns the details written; what is written is in the note, not its value.
   */
  private async fillCandidateDetails(
    tx: Prisma.TransactionClient,
    agencyId: string,
    candidateId: string,
    missing: readonly ClientFormDetail[],
    details: ClientFormDetailsDto,
  ): Promise<ClientFormDetail[]> {
    const given = missing.filter(
      (detail) => (details[detail] ?? null) !== null,
    );
    if (given.length === 0) return [];
    const { email, education, experienceMonths, dateOfBirth } = details;
    const has = (detail: ClientFormDetail) => given.includes(detail);
    if (has('email') && email) {
      const taken = await tx.candidate.findFirst({
        where: { agencyId, email, id: { not: candidateId } },
        select: { id: true },
      });
      if (taken) throw new ConflictException(EMAIL_TAKEN);
    }
    await tx.candidate.update({
      where: { id: candidateId },
      data: {
        ...(has('email') ? { email } : {}),
        ...(has('education') ? { education } : {}),
        ...(has('experienceMonths') ? { experienceMonths } : {}),
        ...(has('dateOfBirth') ? birthColumn(dateOfBirth) : {}),
      },
    });
    return given;
  }

  /**
   * `GET /submissions/duplicate-check` (T-1646, FLOW-023 to FLOW-025): what a recruiter should know
   * before putting a candidate forward: a standing application for this job (refused), a joined
   * candidate (refused) and the candidate's other live applications that have not ended (a warning).
   * The candidate must be one the caller may write; other applications are limited to the caller's scope.
   */
  async duplicateCheck(
    caller: Caller,
    query: DuplicateCheckQuery,
  ): Promise<DuplicateCheckResponse> {
    const candidate = await this.prisma.candidate.findFirst({
      where: {
        AND: [
          { id: query.candidateId },
          candidateWriteScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true, vendorId: true },
    });
    if (!candidate) throw new BadRequestException(NO_CANDIDATE);
    const othersWhere: Prisma.SubmissionWhereInput = {
      candidateId: candidate.id,
      stage: { notIn: ['DROPPED', 'JOINED'] },
      ...LIVE_SUBMISSION,
      ...(query.requirementId
        ? { NOT: { requirementId: query.requirementId } }
        : {}),
    };
    const [sameJob, joined, others, allCount, visibleCount, lastContact] =
      await Promise.all([
        query.requirementId
          ? this.prisma.submission.findFirst({
              where: sameJobBlock(candidate.id, query.requirementId),
              select: { id: true },
            })
          : null,
        this.prisma.submission
          .findFirst({ where: joinedWhere(candidate.id), select: { id: true } })
          .then(
            async (row) =>
              row !== null &&
              (await joinedLockStands(
                this.prisma,
                candidate.id,
                indiaDay(new Date()),
              )),
          ),
        this.prisma.submission.findMany({
          where: {
            AND: [
              {
                candidateId: candidate.id,
                stage: { notIn: ['DROPPED', 'JOINED'] },
                ...LIVE_SUBMISSION,
              },
              submissionScope(caller),
              query.requirementId
                ? { NOT: { requirementId: query.requirementId } }
                : {},
            ],
          },
          select: {
            id: true,
            stage: true,
            requirement: { select: { id: true, code: true, title: true } },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: DUPLICATE_OTHERS_SHOWN,
        }),
        // T-1725: live applications the caller's scope hides still count, as a number with no detail.
        this.prisma.submission.count({ where: othersWhere }),
        this.prisma.submission.count({
          where: { AND: [othersWhere, submissionScope(caller)] },
        }),
        lastContactOutcome(this.prisma, candidate.id),
      ]);
    return {
      alreadyOnThisJob: Boolean(sameJob),
      joined,
      activeElsewhere: others,
      activeElsewhereHidden: Math.max(0, allCount - visibleCount),
      lastContactOutcome: lastContact,
      needsInterested: candidate.vendorId === null,
    };
  }

  /**
   * `POST /submissions` (T-888, D-161): `create`, then the requirement's pre-screening answers,
   * in one transaction. A missing mandatory answer or an unmet knockout is a 400 and no
   * submission is left behind. The vendor portal passes its own transaction and `hideKnockout`
   * (T-881, D-181). Assigning a lead calls `create` directly and is not screened. With `interviewAt` round 1 is booked
   * in the same transaction (T-2356, D-22356); place, mode or interviewer without it is a 400.
   */
  async createScreened(
    caller: Caller,
    dto: CreateSubmissionDto,
    options: {
      db?: Prisma.TransactionClient;
      note?: string;
      hideKnockout?: boolean;
      /**
       * The caller already proved the requirement is theirs to use (a published job for a vendor, D-210). `'scope'`
       * skips only the requirement scope and keeps the agency's required fields: a vendor's assigned job proved against
       * the Manager and put forward under the mapped recruiter (T-2338, D-22338).
       */
      requirementChecked?: boolean | 'scope';
      /**
       * The caller already proved the candidate is theirs to put forward: the vendor portal's own candidate, which its
       * mapped recruiter may own while the vendor's Manager is the fallback submission owner (T-2338, D-22338).
       */
      candidateChecked?: boolean;
      /** Staff adding by hand: the latest contact must be Interested (T-2057, D-2241). The vendor portal leaves it off. */
      requireInterested?: boolean;
      /**
       * Staff `POST /submissions` (T-2457, D-22457) and the vendor portal's put-forward (T-2457a, D-22502): check and
       * store the answers to the client's own submission fields. Job applications and other paths leave it off: they are
       * not shown the fields.
       */
      askClientFields?: boolean;
      /**
       * With `askClientFields`: the client's name when the one answering must not learn it, a vendor on a confidential
       * job (T-2502, D-22502). The questions were shown with the name masked, so the answers and errors are too.
       */
      hiddenClientName?: string;
    } = {},
  ): Promise<SubmissionResponse> {
    const interviewAt = dto.interviewAt;
    // Place, mode and interviewer describe the round the request books, so they need its date (T-2356, D-22356).
    if (
      !interviewAt &&
      (dto.interviewLocation || dto.interviewerName || dto.interviewMode)
    ) {
      throw new BadRequestException(INTERVIEW_DETAILS_NEED_TIME);
    }
    const run = async (tx: Prisma.TransactionClient) => {
      let submission = await this.create(
        caller,
        dto,
        tx,
        options.note ?? null,
        true,
        options.requirementChecked,
        options.requireInterested,
        options.candidateChecked,
      );
      await this.prescreening.recordAnswers(
        tx,
        dto.requirementId,
        submission.id,
        dto.answers ?? [],
        options.hideKnockout,
      );
      // After `create` proved the requirement is the caller's to use, so a job out of scope never describes its fields.
      if (options.askClientFields) {
        const answers = await this.recordClientFieldAnswers(
          tx,
          dto.requirementId,
          submission.id,
          dto.clientFieldAnswers ?? {},
          Boolean(interviewAt),
          options.hiddenClientName,
        );
        submission = { ...submission, clientFieldAnswers: answers ?? [] };
      }
      // Round 1 with the submission, or neither (T-2356, D-22356): the same write path as POST /interviews, which also
      // moves the stage to Interview scheduled, so the candidate shows in Interview tracking.
      if (interviewAt) {
        const time = interviewTime(interviewAt);
        await scheduleRound(tx, {
          submissionId: submission.id,
          scheduledAt: time.at,
          timeSet: time.timeSet,
          mode: dto.interviewMode ?? null,
          location: dto.interviewLocation ?? null,
          interviewerName: dto.interviewerName ?? null,
          createdById: caller.id,
        });
      }
      return submission;
    };
    if (options.db) return run(options.db);
    const submission = await this.prisma.$transaction(run);
    // The booked round moved the stage after `create` read the row: answer with the row as it now is.
    return interviewAt ? this.findOne(caller, submission.id) : submission;
  }

  /**
   * Checks the answers to the requirement's client's live submission fields and stores them on the new submission with
   * a label snapshot (T-2457, D-22457). 400 `CLIENT_FIELDS_MISSING` / `CLIENT_FIELDS_INVALID` roll the whole put-forward
   * back. With round 1 booked in the same request (`booking`), a missing required answer is the booking's 409
   * `CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW` with `fieldIds` instead (T-2479, D-22479), the same refusal as POST /interviews.
   * A client with no live fields stores nothing. `hiddenClientName` keeps the client's name out of the 400 (T-2502).
   */
  private async recordClientFieldAnswers(
    tx: Prisma.TransactionClient,
    requirementId: string,
    submissionId: string,
    answers: Record<string, string>,
    booking: boolean,
    hiddenClientName?: string,
  ): Promise<ClientFieldAnswerSnapshot[] | null> {
    const fields = await this.clientFields(tx, requirementId);
    if (fields.length === 0) return null;
    if (booking) {
      const { missing } = clientFieldAnswerProblems(fields, answers);
      if (missing.length > 0) throw clientFormRequired(fields, missing);
    }
    const stored = clientFieldAnswerSnapshots(
      fields,
      answers,
      hiddenClientName,
    );
    if (stored) {
      await tx.submission.update({
        where: { id: submissionId },
        data: {
          clientFieldAnswers: stored.map((a) => ({ ...a })),
          clientFormFilledAt: new Date(),
        },
      });
    }
    return stored;
  }

  /** The live submission fields of the requirement's client, in form order (T-2457). */
  private async clientFields(
    tx: Prisma.TransactionClient,
    requirementId: string,
  ) {
    const requirement = await tx.requirement.findFirst({
      where: { id: requirementId },
      select: {
        client: {
          select: {
            submissionCustomFields: {
              where: { archivedAt: null },
              select: CLIENT_CUSTOM_FIELD_SELECT,
              orderBy: CLIENT_CUSTOM_FIELD_ORDER,
              take: CLIENT_CUSTOM_FIELDS_MAX,
            },
          },
        },
      },
    });
    return requirement?.client.submissionCustomFields ?? [];
  }

  /** The pre-screening answers and score of one submission. */
  prescreen(caller: Caller, id: string): Promise<SubmissionPrescreenResponse> {
    return this.prescreening.ofSubmission(caller, id);
  }

  /**
   * Puts a candidate forward for a requirement at `INTERESTED`, owned by the caller, and writes
   * the first stage-log row (null → Interested) with it. The candidate and the requirement must
   * be active and in the caller's scope, the requirement open and its client not archived (else
   * 400). One submission per candidate per requirement, whoever owns the first (409). Pass a
   * transaction client as `db`
   * to do it inside the caller's transaction (assigning a lead to a requirement, T-309, D-054),
   * and a `note` to put on the first log row. `screened` is for `createScreened` only: every other
   * caller is refused (400) on a requirement with required pre-screening questions (D-161).
   * A vendor's candidate is also held to the vendor's caps (409, T-880, D-246).
   * `requirementChecked` skips the requirement scope for the vendor portal's published jobs only (T-848, D-210);
   * `'scope'` skips the scope but not the required fields (a vendor's assigned job under its recruiter, T-2338).
   * `candidateChecked` skips the candidate scope for the vendor portal's own candidate only (T-2338, D-22338).
   * `requireInterested` (staff `POST /submissions` only) needs the candidate's latest contact to be Interested, 409
   * otherwise (T-2057, D-2241), except for a vendor's candidate (T-2538); it is checked after the scope, so a candidate outside it still gets the 400.
   */
  async create(
    caller: Caller,
    dto: CreateSubmissionDto,
    db: Prisma.TransactionClient = this.prisma,
    note: string | null = null,
    screened = false,
    requirementChecked: boolean | 'scope' = false,
    requireInterested = false,
    candidateChecked = false,
  ): Promise<SubmissionResponse> {
    const candidate = await db.candidate.findFirst({
      where: {
        AND: [
          { id: dto.candidateId },
          // `{}` matches every row inside AND; only the vendor portal, which proved the candidate is its own, skips it.
          candidateChecked ? {} : candidateWriteScope(caller),
          { archivedAt: null },
        ],
      },
      select: {
        id: true,
        code: true,
        name: true,
        vendorId: true,
        submittedByVendorUserId: true,
        customFields: true,
        currentCtcPaise: true,
        expectedCtcPaise: true,
        noticePeriodDays: true,
        currentLocation: true,
        dateOfBirth: true,
        skills: true,
        resumeKey: true,
      },
    });
    if (!candidate) throw new BadRequestException(NO_CANDIDATE);
    // The vendor is the one who spoke to its candidate (D-2241), and staff log no contact on one (T-2538, D-22533).
    if (requireInterested && !candidate.vendorId) {
      await assertInterestedContact(db, candidate.id);
    }
    // A vendor's caps are checked under a row lock that must last until the insert commits (D-247).
    if (candidate.vendorId && db === this.prisma) {
      return this.prisma.$transaction((tx) =>
        this.create(
          caller,
          dto,
          tx,
          note,
          screened,
          requirementChecked,
          requireInterested,
          candidateChecked,
        ),
      );
    }
    const requirement = await db.requirement.findFirst({
      where: {
        AND: [
          { id: dto.requirementId },
          // `{}` matches every row inside AND; only a caller that checked visibility itself may skip the scope.
          requirementChecked ? {} : requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: {
        id: true,
        code: true,
        status: true,
        approvalStatus: true,
        client: {
          select: { archivedAt: true, requiredSubmissionFields: true },
        },
      },
    });
    if (!requirement) throw new BadRequestException(NO_REQUIREMENT);
    if (requirement.client.archivedAt) {
      throw new BadRequestException(CLIENT_ARCHIVED);
    }
    if (requirement.status !== 'OPEN') {
      throw new BadRequestException(NOT_OPEN);
    }
    if (requirement.approvalStatus !== 'APPROVED') {
      throw new BadRequestException(NOT_APPROVED);
    }
    // A path that did not ask the pre-screening questions cannot put a candidate on a job that requires them (D-161).
    // After the scope checks, so a requirement outside the caller's reach is never locked or described. Both branches
    // lock the requirement here, before the insert below: the other way round deadlocks (T-2565).
    if (screened) {
      await this.prescreening.lockRequirement(db, requirement.id);
    } else {
      await this.prescreening.assertNoRequiredQuestions(db, requirement.id);
    }
    // Fields the Owner marked required at submission must be filled first (T-990, D-945). The vendor portal's
    // published jobs skip it: a vendor cannot see or fill the agency's custom fields.
    if (requirementChecked !== true) {
      const required = await db.customField.findMany({
        where: {
          agencyId: caller.agencyId,
          entity: 'CANDIDATE',
          archivedAt: null,
          requiredAtSubmission: true,
        },
        select: { id: true, label: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: CANDIDATE_FIELDS_MAX,
      });
      const missing = missingRequiredSentence(required, candidate.customFields);
      if (missing) throw candidateIncomplete(missing);
    }
    // Extra fields the client requires of every candidate put forward to it (T-2316, D-22316). Runs for the staff path and
    // the vendor portal alike, and unlike the custom fields above it is not skipped on a published job.
    const clientMissing = missingSubmissionFieldSentence(
      missingSubmissionFields(
        candidate,
        requirement.client.requiredSubmissionFields,
      ),
    );
    if (clientMissing) throw candidateIncomplete(clientMissing);
    const existing = await db.submission.findFirst({
      where: sameJobBlock(candidate.id, requirement.id),
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_SUBMITTED);
    const joined = await db.submission.findFirst({
      where: joinedWhere(candidate.id),
      select: { id: true },
    });
    // Locked only while a replacement period is running (T-2055, D-2122); most candidates have no Joined row at all.
    if (
      joined &&
      (await joinedLockStands(db, candidate.id, indiaDay(new Date())))
    ) {
      throw new ConflictException(CANDIDATE_JOINED);
    }
    if (candidate.vendorId) {
      await assertWithinVendorCaps(db, candidate.vendorId, requirement.id);
      await assertWithinSeatCap(
        db,
        candidate.vendorId,
        candidate.submittedByVendorUserId,
      );
    }

    // Reusing a candidate on another job (T-1912, D-1912): both pipeline references go on the first log row.
    const earlier = await earlierPipelines(db, candidate.id, requirement.id);
    const reuseNote = reuseLogNote(earlier, requirement.code, candidate);
    try {
      let row = await db.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: caller.id,
          stage: 'INTERESTED',
          stageChanges: {
            create: {
              fromStage: null,
              toStage: 'INTERESTED',
              changedById: caller.id,
              note: [note, reuseNote].filter(Boolean).join(' ') || null,
            },
          },
        },
        select: SUBMISSION_SELECT,
      });
      let people: PartnerCallExtras['people'];
      // A vendor's candidate called while it had no job keeps that call on its first row (T-2543, D-22543).
      if (
        candidate.vendorId &&
        (await carryPartnerCallStatus(db, {
          id: row.id,
          candidateId: candidate.id,
        }))
      ) {
        row = await db.submission.findUniqueOrThrow({
          where: { id: row.id },
          select: SUBMISSION_SELECT,
        });
        people = (await partnerCallPeople(db, [row])).get(row.id);
      }
      if (earlier.length > 0) {
        const me = await db.user.findFirst({
          where: { id: caller.id, ...inAgency(caller) },
          select: {
            name: true,
            reportsToId: true,
            reportsTo: { select: { id: true, role: true } },
          },
        });
        if (me) {
          // A Team Lead is not told of a vendor's candidate they may not see (T-2486a, D-22486a).
          const hidden =
            candidate.vendorId !== null &&
            me.reportsTo !== null &&
            hiddenFromLead(me.reportsTo, {
              vendorId: candidate.vendorId,
              jobTeam: await db.requirementAssignment.findMany({
                where: {
                  requirementId: requirement.id,
                  userId: me.reportsTo.id,
                  requirement: notCovering(me.reportsTo.id),
                },
                select: { userId: true },
                take: 1,
              }),
            });
          await notifyReuse(db, {
            caller: {
              id: caller.id,
              name: me.name,
              reportsToId: hidden ? null : me.reportsToId,
            },
            agencyId: caller.agencyId,
            candidate,
            requirementCode: requirement.code,
            earlier,
          });
        }
      }
      // A new submission has no post-interview outcome yet, so no note.
      const movable = await movableIds(db, caller, [row]);
      return toResponse(caller, row, null, movable.has(row.id), {
        canLogCall: false,
        people,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(ALREADY_SUBMITTED);
      }
      throw error;
    }
  }

  /**
   * Moves a submission to another stage and logs who, when, from, to and the note, together.
   * Any stage may follow any other (corrections included); the same stage is a 400, and so is a
   * move to Joined before the submission has a joining row (T-432, D-095: a joining counts on its
   * date, so Joined needs one). 404 outside `submissionMoveScope`: the write scope, plus a joining's outcome for the
   * Team Lead who owns the client's onboarding (D-22486a). A move racing another one gets
   * 409: the update only applies while the stage is still the one this request read. A move to
   * Selected or Dropped, or a step back (`isStepBackMove`), is 403 `NOT_STAGE_DECIDER` for anyone but the client's Manager and the Owner: it goes through a
   * stage-change request (T-800, D-133, T-2516, D-22516). A move to Joined is 403
   * `NOT_JOINING_CONFIRMER` for anyone but the Owner and the client's onboarding owner, who are asked by request instead
   * (T-2363, D-22363); confirming Not joined from Pending is 403 `NOT_OUTCOME_DECIDER` for anyone who does not decide the joining (T-2240).
   * A move into Interview scheduled from another stage (a custom stage under it included) books the round, or the
   * candidate has one that stands: else 400 `INTERVIEW_ROUND_REQUIRED` (T-2509, D-22509).
   */
  async move(
    caller: Caller,
    id: string,
    dto: MoveSubmissionDto,
  ): Promise<SubmissionResponse> {
    const current = await this.rowIn(
      submissionMoveScope(caller, dto.stage),
      id,
    );
    const sameStage = current.stage === dto.stage;
    // Not sent keeps the custom stage within the same stage (a status-only change); null or another stage clears it.
    const customStageId =
      dto.customStageId === undefined
        ? sameStage
          ? (current.customStage?.id ?? null)
          : null
        : dto.customStageId;
    const customChange = customStageId !== (current.customStage?.id ?? null);
    // A move between the columns of one stage keeps the status unless it names one (T-2456, D-22456).
    const status =
      sameStage && customChange && dto.status === undefined
        ? current.status
        : (dto.status ?? null);
    if (
      sameStage &&
      !customChange &&
      (status === null || status === current.status)
    ) {
      const nameOf = await loadStageNames(this.prisma, caller.agencyId);
      throw new BadRequestException(
        status
          ? `This candidate is already at ${SUBMISSION_STATUS_LABEL[status]}.`
          : `This candidate is already at ${current.customStage?.label ?? nameOf(dto.stage)}.`,
      );
    }
    if (dto.customStageId) {
      await this.assertCustomStage(caller, dto.customStageId, dto.stage);
    }
    // Only a status the move names books a round; one kept from before does not (T-2058).
    await assertStatusFits(
      this.prisma,
      caller.agencyId,
      dto.stage,
      dto.status ?? null,
      dto.interviewAt,
      Boolean(
        dto.interviewLocation || dto.interviewerName || dto.interviewMode,
      ),
    );
    if (!sameStage) {
      // Who may decide first, so anyone else is sent to the request even before the joining date is set (T-2363).
      await assertOutcomeDecider(this.prisma, caller, {
        submissionId: id,
        from: current.stage,
        to: dto.stage,
      });
      await assertJoiningSet(this.prisma, id, dto.stage);
      await assertMoveAllowed(this.prisma, {
        submissionId: id,
        from: current.stage,
        to: dto.stage,
        note: dto.note,
      });
    }
    await assertRejectionReason(
      this.prisma,
      caller.agencyId,
      dto.stage,
      dto.rejectionReasonId,
    );
    assertDroppedOn(dto.stage, dto.droppedOn);
    assertRoundBehindMove({
      from: current.stage,
      to: dto.stage,
      books: Boolean(dto.interviewAt),
      hasInterviewRound: current.interviews.length > 0,
    });
    const interviewAt = dto.interviewAt;
    await this.prisma.$transaction(async (tx) => {
      // The booking this move skips asks for the client form, so the move does too (T-2535, D-22533).
      await takeClientFormForMove(tx, {
        submissionId: id,
        from: current.stage,
        to: dto.stage,
      });
      await changeStage(tx, {
        submissionId: id,
        from: current.stage,
        to: dto.stage,
        changedById: caller.id,
        note: dto.note,
        rejectionReasonId: dto.rejectionReasonId,
        droppedOn: dto.droppedOn,
        status,
        customStageId: dto.customStageId,
      });
      // What the move says of a round that is due: it closes, and an attended candidate goes on Lineups (T-2521, T-2536).
      if (!sameStage) {
        await closeInterviewOnMove(tx, {
          submissionId: id,
          from: current.stage,
          to: dto.stage,
          status,
          changedById: caller.id,
          note: dto.note,
          now: new Date(),
        });
      }
      // Proceed for interview books the next round with the move, or neither happens (T-2058, D-2281).
      if (interviewAt) {
        const time = interviewTime(interviewAt);
        await scheduleRound(tx, {
          submissionId: id,
          scheduledAt: time.at,
          timeSet: time.timeSet,
          mode: dto.interviewMode ?? null,
          location: dto.interviewLocation ?? null,
          interviewerName: dto.interviewerName ?? null,
          createdById: caller.id,
        });
      }
    });
    // Read back in the scope the move was allowed in: an onboarding owner does not read a vendor's row otherwise.
    return this.respondOne(
      caller,
      await this.rowIn(joiningWorkScope(caller), id),
    );
  }

  /**
   * Sets the post-interview outcome by hand (T-2469, D-22469): HR select, Shortlisted, Shared with client, or any
   * other outcome as a correction. Held to `submissionWriteScope` (404 outside it); the same outcome again is a 400, read under a row lock (T-2484).
   * Never moves the stage or the status within it; `setPostInterviewStatus` logs from, to, who and the note. Selected and
   * Rejected are set, and replaced once set (T-2537), only by the client's Manager and the Owner, who move to Selected without approval: anyone else gets
   * 403 `POST_INTERVIEW_NEEDS_APPROVAL` (T-2479, D-22479, T-2516, D-22516a).
   */
  async setPostInterview(
    caller: Caller,
    id: string,
    dto: SetPostInterviewStatusDto,
  ): Promise<SubmissionResponse> {
    const current = await this.visible(caller, id, true);
    // Selected and Rejected stand for the stage move, which only the client's Manager and the Owner make (T-2516): nobody
    // else sets one or replaces one that is there (T-2537, D-22533).
    const assertMaySet = (status: PostInterviewStatus) => {
      if (
        canSetPostInterviewStatus(
          caller.role,
          status,
          decidesStage(caller, current.requirement.client),
        )
      ) {
        return;
      }
      throw new ForbiddenException({
        statusCode: 403,
        message: POST_INTERVIEW_NEEDS_APPROVAL_MESSAGE,
        error: 'Forbidden',
        code: POST_INTERVIEW_NEEDS_APPROVAL,
      });
    };
    assertMaySet(dto.status);
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. The same-outcome check reads under it, so two people setting the
      // same outcome at once get one write and one 400, never two log rows (T-2484).
      const [locked] = await tx.$queryRaw<
        { postInterviewStatus: PostInterviewStatus | null }[]
      >`SELECT "postInterviewStatus" FROM "submissions" WHERE "id" = ${id} AND "archivedAt" IS NULL FOR UPDATE`;
      if (!locked) throw new NotFoundException(NO_SUBMISSION);
      if (locked.postInterviewStatus) assertMaySet(locked.postInterviewStatus);
      if (locked.postInterviewStatus === dto.status) {
        throw new BadRequestException(
          `This candidate is already at ${POST_INTERVIEW_STATUS_LABEL[dto.status]}.`,
        );
      }
      await setPostInterviewStatus(tx, {
        submissionId: id,
        to: dto.status,
        changedById: caller.id,
        note: dto.note ?? null,
      });
    });
    return this.findOne(caller, id);
  }

  /** The stage log of one submission, newest first, paginated. */
  async stageChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<StageChangePage> {
    await this.readable(caller, id);
    const where: Prisma.SubmissionStageChangeWhereInput = { submissionId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submissionStageChange.findMany({
        where,
        select: {
          id: true,
          fromStage: true,
          toStage: true,
          fromStatus: true,
          toStatus: true,
          fromCustomStage: CUSTOM_STAGE_REF,
          toCustomStage: CUSTOM_STAGE_REF,
          note: true,
          changedBy: PERSON,
          createdAt: true,
          _count: { select: { noteEdits: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submissionStageChange.count({ where }),
    ]);
    return {
      items: rows.map(({ _count, ...row }) => ({
        ...row,
        editCount: _count.noteEdits,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The stage log and remarks of earlier attempts on the same candidate and job (T-1754, FLOW-023): a
   * retry after the 30 days is a new submission, so the old one's rejection and remarks are read from it.
   * Only earlier submissions in the caller's scope count, so a Recruiter sees their own attempts.
   */
  async earlierAttempts(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<EarlierAttemptPage> {
    const current = await this.readable(caller, id);
    const where: Prisma.SubmissionStageChangeWhereInput = {
      submission: {
        AND: [
          {
            candidateId: current.candidate.id,
            requirementId: current.requirement.id,
            id: { not: id },
            createdAt: { lt: current.createdAt },
          },
          submissionScope(caller),
          LIVE_SUBMISSION,
        ],
      },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submissionStageChange.findMany({
        where,
        select: {
          id: true,
          submissionId: true,
          fromStage: true,
          toStage: true,
          fromStatus: true,
          toStatus: true,
          fromCustomStage: CUSTOM_STAGE_REF,
          toCustomStage: CUSTOM_STAGE_REF,
          note: true,
          changedBy: PERSON,
          createdAt: true,
          _count: { select: { noteEdits: true } },
          submission: {
            select: {
              owner: PERSON,
              rejectionReason: { select: { label: true } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submissionStageChange.count({ where }),
    ]);
    return {
      items: rows.map(({ _count, submission, ...row }) => ({
        ...row,
        editCount: _count.noteEdits,
        attemptOwner: submission.owner,
        attemptRejectionReason: submission.rejectionReason?.label ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The joining confirmation send history of one submission, newest first, paginated (T-1728). */
  async joiningEmails(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<JoiningEmailPage> {
    await this.readable(caller, id);
    const where: Prisma.JoiningEmailWhereInput = { submissionId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joiningEmail.findMany({
        where,
        select: {
          id: true,
          toEmails: true,
          ccEmails: true,
          subject: true,
          status: true,
          error: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.joiningEmail.count({ where }),
    ]);
    return {
      // Rows saved before T-2398a may hold the relay's raw reason: staff see only the plain sentence.
      items: rows.map((r) => ({
        ...r,
        error: staffMailError(r.error),
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Edits the remark of one stage-log row (T-1640). The old text stays: the edit row (who, when, why, before,
   * after) is written in the same transaction as the update. Held to `submissionWriteScope`; a change that is
   * not this submission's is 404. An edit that leaves the text as it was is 400.
   */
  async editStageRemark(
    caller: Caller,
    id: string,
    changeId: string,
    dto: EditStageRemarkDto,
  ): Promise<StageChangeResponse> {
    await this.visible(caller, id, true);
    return this.prisma.$transaction(async (tx) => {
      const change = await tx.submissionStageChange.findFirst({
        where: { id: changeId, submissionId: id },
        select: { note: true },
      });
      if (!change) throw new NotFoundException(NO_STAGE_CHANGE);
      if (change.note === dto.note) {
        throw new BadRequestException('The remark is already this text.');
      }
      await tx.submissionStageChangeNoteEdit.create({
        data: {
          stageChangeId: changeId,
          previousNote: change.note,
          newNote: dto.note,
          reason: dto.reason,
          editedById: caller.id,
        },
      });
      const row = await tx.submissionStageChange.update({
        where: { id: changeId },
        data: { note: dto.note },
        select: {
          id: true,
          fromStage: true,
          toStage: true,
          fromStatus: true,
          toStatus: true,
          fromCustomStage: CUSTOM_STAGE_REF,
          toCustomStage: CUSTOM_STAGE_REF,
          note: true,
          changedBy: PERSON,
          createdAt: true,
          _count: { select: { noteEdits: true } },
        },
      });
      const { _count, ...fields } = row;
      return {
        ...fields,
        editCount: _count.noteEdits,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  /** The edit history of one stage-log remark, newest first, paginated (T-1640). */
  async stageRemarkEdits(
    caller: Caller,
    id: string,
    changeId: string,
    query: PaginationQuery,
  ): Promise<StageRemarkEditPage> {
    await this.readable(caller, id);
    // An unknown change, or one of another submission, is a 404 like the PATCH, not an empty page (T-2410).
    const change = await this.prisma.submissionStageChange.findFirst({
      where: { id: changeId, submissionId: id },
      select: { id: true },
    });
    if (!change) throw new NotFoundException(NO_STAGE_CHANGE);
    const where: Prisma.SubmissionStageChangeNoteEditWhereInput = {
      stageChangeId: changeId,
      stageChange: { submissionId: id },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submissionStageChangeNoteEdit.findMany({
        where,
        select: {
          id: true,
          previousNote: true,
          newNote: true,
          reason: true,
          editedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submissionStageChangeNoteEdit.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * A custom stage named in a move must be the caller's agency's (404 otherwise, like any record outside the scope),
   * live and inside the stage moved to (400), T-2456, D-22456. `moveStage` checks it again under a row lock.
   */
  private async assertCustomStage(
    caller: Caller,
    customStageId: string,
    stage: Stage,
  ): Promise<void> {
    const custom = await this.prisma.pipelineCustomStage.findFirst({
      where: { id: customStageId, agencyId: caller.agencyId },
      select: { kind: true, archivedAt: true },
    });
    if (!custom) throw new NotFoundException(CUSTOM_STAGE_NOT_FOUND);
    if (custom.archivedAt) throw new BadRequestException(CUSTOM_STAGE_GONE);
    if (custom.kind !== stage) {
      throw new BadRequestException(CUSTOM_STAGE_OTHER_STAGE);
    }
  }

  /**
   * A submission the caller may read (T-2494, D-22494): one in `submissionScope`, else a live vendor-sent one in the
   * partner tab's scope (`partnerRow`), so the vendor's Manager opens the partner row they see there. Reads only: every
   * write keeps `visible(caller, id, true)`.
   */
  private async readable(caller: Caller, id: string): Promise<SubmissionRow> {
    try {
      return await this.visible(caller, id);
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
      return this.partnerRow(caller, id);
    }
  }

  /**
   * An active submission in the caller's scope, or 404 (out of scope looks like missing). A write is held to
   * `submissionWriteScope`: a wider record scope reads more, it does not move more (T-865, D-591).
   */
  private async visible(
    caller: Caller,
    id: string,
    forWrite = false,
  ): Promise<SubmissionRow> {
    return this.rowIn(
      forWrite ? submissionWriteScope(caller) : submissionScope(caller),
      id,
    );
  }

  /** An active submission in `scope`, or 404. */
  private async rowIn(
    scope: Prisma.SubmissionWhereInput,
    id: string,
  ): Promise<SubmissionRow> {
    const row = await this.prisma.submission.findFirst({
      where: { AND: [{ id }, scope, LIVE_SUBMISSION] },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw new NotFoundException(NO_SUBMISSION);
    return row;
  }
}
