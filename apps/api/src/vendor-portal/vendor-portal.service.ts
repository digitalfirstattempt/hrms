import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CANDIDATE_FIELDS_MAX,
  LINEUP_STAGES,
  VENDOR_CANDIDATE_STATUS_LABEL,
  VENDOR_VERIFICATION_STEPS,
  isApplicationCallStatus,
  stageName,
  vendorCandidateStatus,
  type PipelineStageRule,
  type PostInterviewStatus,
  type Stage,
  type VendorLineupStage,
} from '@fa/shared';
import { loadPipelineRules } from '../pipeline-config/pipeline-rules.js';
import type { PortalVerificationResponse } from '../vendors/dto/vendor-verification.response.js';
import { vendorOnboardingState } from '../vendor-onboarding/vendor-onboarding.sql.js';
import { vendorAgreementStatus } from '../vendors/vendor-agreement-gate.js';
import { assertVendorAgreementCurrent } from '../vendors/vendor-agreement-gate.js';
import { assertVendorApproved } from '../vendors/vendor-verification.service.js';
import {
  MANAGEMENT_ROLES,
  MANAGER_ASSIGNABLE_ROLES,
  type Role,
} from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  applyCustomChanges,
  normalizeCustomChanges,
  readCustomValues,
} from '../custom-fields/custom-fields.js';
import {
  applicationAnswers,
  applicationFields,
  fillEmptyCustomValues,
} from '../custom-fields/application-fields.js';
import type { ApplicationFieldResponse } from '../custom-fields/dto/application-field.response.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import type { CandidateResumeResponse } from '../candidates/dto/candidate-resume.response.js';
import type { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import {
  normalizePhone,
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_REQUIRED,
} from '@fa/shared';
import {
  isResumeMimeType,
  type UploadedResume,
} from '../candidates/resume-file.js';
import {
  candidateCreditScope,
  peopleScope,
  requirementScope,
  vendorCandidateScope,
  vendorPayoutPortalScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { payoutStanding } from '../vendor-payouts/payout-earnings.js';
import {
  EARNINGS_LINE,
  EARNINGS_SELECT,
  earningsPayouts,
  readPayoutStandings,
} from '../vendor-payouts/payout-earnings-read.js';
import { clientNameOf } from '../common/client-name.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SubmissionsService } from '../submissions/submissions.service.js';
import type {
  PortalAgreementResponse,
  PortalProfileResponse,
} from './dto/portal-profile.response.js';
import type { VendorCapsResponse } from '../vendors/dto/vendor-caps.response.js';
import { vendorCaps } from '../vendors/vendor-caps.js';
import { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { ListVendorLineupsQuery } from './dto/list-vendor-lineups.query.js';
import type { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import type { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import type { SubmitToRequirementDto } from './dto/submit-to-requirement.dto.js';
import { joiningsAwaitingInvoice } from './payout-awaits-invoice.js';
import { gateProblem } from './submission-gates.js';
import { submissionCheck } from './submit-for-approval.js';
import { paymentDaysOn, paymentDaysVersions } from './vendor-payment-days.js';
import { notifyVendorOnboarding } from '../vendors/vendor-onboarding-notices.js';
import { LATEST_ROUND } from '../common/interview-outcome.js';
import { seatLines } from '../common/seat-invoice-line.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  dueInDaysFrom,
  LINEUP_LABEL_WHERE,
  LINEUP_ROW,
  lineupOutcomeWhere,
  replacedJoiningIds,
} from '../submissions/lineups.js';
import type { SetLineupRemarkDto } from '../submissions/dto/set-lineup-remark.dto.js';
import {
  candidatesAskedRequiredFields,
  latestPostInterviewChanges,
  latestStageMoves,
  lineupDateOf,
  vendorLineupMarks,
  vendorSubmitNote,
} from '../submissions/post-interview-status.js';
import type {
  VendorLineupPage,
  VendorLineupRow,
} from './dto/vendor-lineups.response.js';
import type {
  VendorStatusHistoryPage,
  VendorStatusStep,
  VendorSubmissionField,
  VendorSubmissionFormResponse,
  VendorSubmissionPage,
  VendorSubmissionPayout,
  VendorSubmissionResponse,
} from './dto/vendor-submission.response.js';

/** The columns the quality gates read (`GateCandidate`). */
const GATE_SELECT = {
  resumeKey: true,
  currentLocation: true,
  experienceMonths: true,
  currentCtcPaise: true,
  expectedCtcPaise: true,
  noticePeriodDays: true,
} satisfies Prisma.CandidateSelect;

const NOT_FOUND = 'This submission was not found.';

const ALREADY_SUBMITTED = 'You have already submitted for approval.';

/** Most stage-log rows read for one candidate's status history (T-1903). */
const HISTORY_READ_MAX = 500;

/**
 * What a vendor is told when the phone or email is already a candidate. One sentence for both
 * fields, so the answer does not say which matched, and it names no record, owner or vendor
 * (D-025 accepts that a duplicate reveals that *some* candidate has that number).
 */
export const ALREADY_IN_DATABASE =
  'We already have this candidate, so it cannot be submitted again.';

/**
 * Runs a duplicate check or candidate write and turns its 409 into `ALREADY_IN_DATABASE`. Wrap only those calls, so
 * an unrelated 409 is never rewritten.
 */
async function vendorSafe<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ConflictException) {
      throw new ConflictException(ALREADY_IN_DATABASE);
    }
    throw error;
  }
}

/**
 * What a vendor is told when the staff member who manages it is archived or no longer an Owner or
 * Manager (T-711). It says nothing about who or why: staff data never reaches the portal.
 */
export const SUBMISSIONS_UNAVAILABLE =
  'Submissions are not available right now. Please contact the agency.';

/**
 * What a vendor is told when the chosen requirement is not one it may submit against: not shared
 * with it, closed, on hold, archived, unknown, or no longer open to its manager. One sentence for
 * all of them, so an id never reveals another vendor's job or a job's state (D-051).
 */
export const REQUIREMENT_UNAVAILABLE =
  'Choose one of your available requirements.';

/**
 * The fields of `VendorSubmissionResponse`: nothing about staff or other vendors. Of the job only the title, the code
 * and whether its client's name may be shown (T-2396).
 */
const SUBMISSION_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  currentLocation: true,
  experienceMonths: true,
  currentCtcPaise: true,
  expectedCtcPaise: true,
  noticePeriodDays: true,
  education: true,
  sector: true,
  currentCompany: true,
  // Read only to take the answers to the vendor form's own questions (`askedValues`); never sent as stored (T-2561).
  customFields: true,
  // The candidate's latest call, for one with no live job (T-2561, D-22561): the outcome alone.
  latestCall: { select: { outcome: true } },
  resumeFileName: true,
  resumeMimeType: true,
  resumeSizeBytes: true,
  resumeUploadedAt: true,
  vendorRemark: true,
  // Only the stage and the job of the most recently changed submission. The client's name is read only to pass on
  // when the requirement shows it (`clientNameOf`): a confidential client never leaves the API.
  submissions: {
    // A job that was archived is off the vendor's Lineups and the vendor report, so it is off its candidate row too (T-2508).
    where: LIVE_SUBMISSION,
    select: {
      stage: true,
      // Rejected or Not interested within Dropped, for a drop with no reason (`vendorCandidateStatus`, T-2507).
      status: true,
      // The call status alone (T-2528, D-22523): never who called or picked, when, the note or the call log.
      callStatus: true,
      rejectionReason: { select: { vendorFeedback: true, vendorStatus: true } },
      // The joining day only (T-2468): shown once the candidate has Joined. No EMP ID, last day or money.
      // The id only asks whether its payout waits for the invoice (`joiningsAwaitingInvoice`); never sent.
      joining: { select: { id: true, joiningDate: true } },
      requirement: {
        select: {
          // Only to ask whether the vendor may see the job (`visibleJobIds`); never sent.
          id: true,
          title: true,
          code: true,
          showClientName: true,
          client: { select: { name: true } },
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: 1,
  },
  createdAt: true,
} satisfies Prisma.CandidateSelect;

type SubmissionRow = Prisma.CandidateGetPayload<{
  select: typeof SUBMISSION_SELECT;
}>;

/**
 * Payouts read for one page of candidates (T-2375): a page is at most `MAX_PAGE_SIZE` candidates, and a candidate has
 * one live payout per joining plus the cancelled ones before it.
 */
export const PAYOUT_READ_MAX = 500;

/** The stages each Lineups filter keeps (T-2375, T-2508): selected counts Selected, and Joined, which comes after it. */
export const LINEUP_STAGE_IN: Record<VendorLineupStage, readonly Stage[]> = {
  SELECTED_OR_JOINED: ['SELECTED', 'JOINED'],
  JOINED: ['JOINED'],
};

/**
 * A payout as the timeline needs it, with the candidate it belongs to: what the earnings buckets read
 * (`EARNINGS_SELECT`, so "Payout eligible" follows the Payouts page's rule, T-2396) and the paid day. Only the state,
 * the two days and `eligible` are sent on: no amount, client, job or staff.
 */
const SUBMISSION_PAYOUT_SELECT = {
  ...EARNINGS_SELECT,
  paidOn: true,
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: {
        select: { candidateId: true, invoiceLines: EARNINGS_LINE },
      },
      ...seatLines(EARNINGS_LINE),
    },
  },
} satisfies Prisma.VendorPayoutSelect;

/**
 * The day the candidate joined (T-2468, Excel LINEUPS "DOJ"): only once the latest submission is Joined; null before
 * (a Selected candidate's planned day is not shown to the vendor) and after a drop. My submissions reads it as is; Lineups
 * also keeps the day of a placement that joined and was dropped later (`lineupJoiningDate`, D-22502).
 */
export function vendorJoiningDate(
  latest:
    | {
        stage: Stage;
        joining: { joiningDate: Date } | null;
      }
    | undefined,
): string | null {
  if (!latest || latest.stage !== 'JOINED') return null;
  return latest.joining ? fromDbDate(latest.joining.joiningDate) : null;
}

/**
 * The DOJ of a vendor Lineups row (T-2502, D-22502): the day joined at Joined, and still after a drop when the stage log
 * says the row had reached Joined; null before Joined and for a drop before it.
 */
export function lineupJoiningDate(
  row: { stage: Stage; joining: { joiningDate: Date } | null },
  hadJoined: boolean,
): string | null {
  if (row.stage === 'DROPPED' && hadJoined) {
    return row.joining ? fromDbDate(row.joining.joiningDate) : null;
  }
  return vendorJoiningDate(row);
}

/** The optional profile a vendor sends on submit (T-2502, D-22502); a linked candidate gets only the ones it lacks. */
const PROFILE_FIELDS = ['education', 'sector', 'currentCompany'] as const;

/**
 * A vendor Lineups row (T-2471, D-22471): the vendor's own candidate, the job (sent when visible, T-2396, or when the
 * vendor put the row forward itself, D-22502), the
 * outcome, the joining day, EMP ID and last working day of its own candidate's joining (T-2496, D-22496) and both
 * remarks; the vendor's standard payout days for the payment days. No staff, fee or billing is selected.
 */
const LINEUP_SELECT = {
  id: true,
  stage: true,
  // The status within the stage: Dropped with Not interested shows "Not interested" (T-2484).
  status: true,
  postInterviewStatus: true,
  rejectionReason: { select: { vendorStatus: true } },
  vendorRemark: true,
  managerRemark: true,
  candidate: {
    select: {
      id: true,
      name: true,
      phone: true,
      currentLocation: true,
      vendor: { select: { payoutDays: true } },
      // The Reference (T-2561): the vendor's own login, never the staff owner or credited recruiter.
      submittedByVendorUser: { select: { isMain: true, name: true } },
    },
  },
  requirement: {
    select: {
      id: true,
      title: true,
      code: true,
      showClientName: true,
      client: { select: { name: true } },
    },
  },
  joining: {
    select: {
      id: true,
      joiningDate: true,
      employeeCode: true,
      lastWorkingDay: true,
    },
  },
  // The latest round that stands, as staff Lineups print it (T-2508).
  interviews: LATEST_ROUND,
} satisfies Prisma.SubmissionSelect;

/**
 * The Dropped rows that ended as `status` for the vendor: the `where` twin of `vendorCandidateStatus` (`droppedAs`): the
 * reason the agency gave decides, else the status within Dropped. Change both together.
 */
function droppedAsWhere(
  status: 'REJECTED' | 'NOT_INTERESTED',
): Prisma.SubmissionWhereInput {
  return {
    stage: 'DROPPED',
    OR: [
      { rejectionReason: { vendorStatus: status } },
      { rejectionReasonId: null, status },
    ],
  };
}

/**
 * The outcome filter of the vendor's Lineups (T-2515). Its Outcome cell is one text (`lineupOutcomeLabel`, `droppedAs`
 * for a drop), so a filter returns the rows that read so: the staff filter (`lineupOutcomeWhere`) while the stage does
 * not say more, plus the ones at Selected for Selected and the drops shown as Rejected for Rejected. A joined candidate is
 * under none of them; the stage filter finds it.
 */
export function vendorLineupOutcomeWhere(
  status: PostInterviewStatus,
): Prisma.SubmissionWhereInput {
  const open: Prisma.SubmissionWhereInput = {
    AND: [lineupOutcomeWhere(status), { stage: { notIn: [...LINEUP_STAGES] } }],
  };
  if (status === 'SELECTED') return { OR: [open, { stage: 'SELECTED' }] };
  if (status === 'REJECTED') return { OR: [open, droppedAsWhere(status)] };
  return open;
}

/**
 * The `where` of the vendor's Lineups (T-2471): live submissions of the signed-in login's own candidates
 * (`vendorCandidateScope`, a seat only what it added) that are on Lineups (`LINEUP_ROW`); `q` matches the name, `stage`
 * keeps the rows there now, `postInterviewStatus` and `label` (T-2515) the rows that read so. The dashboard's Selected and Joined counts are this `where` too (T-2508), so a card and the
 * list it opens cannot differ.
 */
export function vendorLineupsWhere(
  vendor: VendorSession,
  {
    q,
    stage,
    postInterviewStatus,
    label,
  }: Pick<
    ListVendorLineupsQuery,
    'q' | 'stage' | 'postInterviewStatus' | 'label'
  >,
): Prisma.SubmissionWhereInput {
  const filters: Prisma.SubmissionWhereInput[] = [
    { candidate: vendorCandidateScope(vendor) },
    LIVE_SUBMISSION,
    LINEUP_ROW,
  ];
  if (q) {
    filters.push({
      candidate: { name: { contains: q, mode: 'insensitive' } },
    });
  }
  if (stage) filters.push({ stage: { in: [...LINEUP_STAGE_IN[stage]] } });
  if (postInterviewStatus) {
    filters.push(vendorLineupOutcomeWhere(postInterviewStatus));
  }
  if (label) {
    filters.push(
      label === 'NOT_INTERESTED'
        ? droppedAsWhere(label)
        : LINEUP_LABEL_WHERE[label],
    );
  }
  return { AND: filters };
}

/** What a page of submissions is mapped with, read once for all its rows. */
type SubmissionPageFacts = {
  rules: readonly PipelineStageRule[];
  payouts: ReadonlyMap<string, VendorSubmissionPayout>;
  visibleJobIds: ReadonlySet<string>;
  /** The questions the vendor form asks (`applicationFields`). */
  asked: readonly ApplicationFieldResponse[];
  /** The required-at-submission fields that form does not ask, and the candidates whose vendor a job asked them of. */
  required: readonly ApplicationFieldResponse[];
  requiredAskedOf: ReadonlySet<string>;
  /** The joinings whose payout waits for the client's invoice. */
  awaitsInvoice: ReadonlySet<string>;
};

/**
 * The questions the vendor was asked with this candidate's answers (T-2561): the form's own, then the required fields
 * its job asked (`required`, only the answered ones: a put-forward never leaves one blank). Built from the questions,
 * never from the stored map, so a staff-only, archived or unknown field cannot reach the vendor.
 */
function askedValues(
  asked: readonly ApplicationFieldResponse[],
  required: readonly ApplicationFieldResponse[],
  stored: Prisma.JsonValue,
): VendorSubmissionField[] {
  const values = readCustomValues(stored);
  const answer = (field: ApplicationFieldResponse) => ({
    ...field,
    value: values[field.id] ?? null,
  });
  return [
    ...asked.map(answer),
    ...required.map(answer).filter((field) => field.value !== null),
  ];
}

/** The agency's live required-at-submission fields (T-2406), oldest first: what a vendor may fill and read of them. */
function requiredFields(
  db: Pick<Prisma.TransactionClient, 'customField'>,
  agencyId: string,
  filter: Pick<Prisma.CustomFieldWhereInput, 'askOnApplicationForms'> = {},
): Promise<ApplicationFieldResponse[]> {
  return db.customField.findMany({
    where: {
      agencyId,
      entity: 'CANDIDATE',
      archivedAt: null,
      requiredAtSubmission: true,
      ...filter,
    },
    select: { id: true, label: true, type: true, options: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: CANDIDATE_FIELDS_MAX,
  });
}

/**
 * Who at the vendor sent a candidate (T-2561, D-22561): the recruiter seat by name; the main login has none and is the
 * company itself, and so is a candidate no login sent.
 */
function referenceOf(
  login: { isMain: boolean; name: string | null } | null,
  vendorName: string,
): string {
  return (!login?.isMain && login?.name?.trim()) || vendorName;
}

function toResponse(
  row: SubmissionRow,
  {
    rules,
    payouts,
    visibleJobIds,
    asked,
    required,
    requiredAskedOf,
    awaitsInvoice,
  }: SubmissionPageFacts,
): VendorSubmissionResponse {
  const {
    customFields,
    latestCall,
    resumeFileName,
    resumeMimeType,
    resumeSizeBytes,
    resumeUploadedAt,
    vendorRemark,
    submissions,
    createdAt,
    ...fields
  } = row;
  let resume: CandidateResumeResponse | null = null;
  // The resume columns are all set or all null (CHECK candidates_resume_complete).
  if (
    resumeFileName &&
    resumeMimeType &&
    resumeSizeBytes !== null &&
    resumeUploadedAt
  ) {
    if (!isResumeMimeType(resumeMimeType)) {
      throw new Error(`Candidate ${row.id} has an unknown resume type.`);
    }
    resume = {
      fileName: resumeFileName,
      mimeType: resumeMimeType,
      sizeBytes: resumeSizeBytes,
      uploadedAt: resumeUploadedAt.toISOString(),
    };
  }
  const status = submissions[0]
    ? vendorCandidateStatus(
        submissions[0].stage,
        submissions[0].rejectionReason?.vendorStatus ?? null,
        submissions[0].status,
      )
    : null;
  // A live job's own status wins, even while nobody called on it; the candidate's latest call only without one (T-2561).
  const callStatus = submissions[0]
    ? submissions[0].callStatus
    : latestCall?.outcome;
  return {
    ...fields,
    customFields: askedValues(
      asked,
      requiredAskedOf.has(row.id) ? required : [],
      customFields,
    ),
    resume,
    status,
    statusLabel: status ? VENDOR_CANDIDATE_STATUS_LABEL[status] : null,
    stage: submissions[0]?.stage ?? null,
    // The CHECK keeps the column to the four call statuses; the guard only narrows the enum type.
    callStatus:
      callStatus != null && isApplicationCallStatus(callStatus)
        ? callStatus
        : null,
    // Only a job the vendor may see in its own job list (T-2396): staff can place a vendor's candidate on a
    // requirement that was never shared with the vendor, and its title, code and client must not leak this way.
    job:
      submissions[0] && visibleJobIds.has(submissions[0].requirement.id)
        ? {
            title: submissions[0].requirement.title,
            code: submissions[0].requirement.code,
            clientName: clientNameOf(submissions[0].requirement),
          }
        : null,
    stageLabel: submissions[0] ? stageName(rules, submissions[0].stage) : null,
    rejection: submissions[0]?.rejectionReason
      ? { vendorFeedback: submissions[0].rejectionReason.vendorFeedback }
      : null,
    remark: vendorRemark,
    submittedAt: createdAt.toISOString(),
    joiningDate: vendorJoiningDate(submissions[0]),
    payout: payouts.get(row.id) ?? null,
    payoutAwaitsInvoice: awaitsInvoice.has(submissions[0]?.joining?.id ?? ''),
  };
}

/**
 * The vendor portal's submissions (T-701, D-040). Every query is limited to the signed-in vendor
 * (`vendorCandidateScope(vendor)`, non-archived); a candidate of another vendor, or one staff
 * added, is a 404, exactly like one that does not exist. A new candidate is created through
 * `CandidatesService.create` (the duplicate check stays in one place) and tagged with the vendor and the consent
 * time. A new candidate or submission is owned by the vendor's mapped recruiter when they may hold it, else by the
 * vendor's Manager (`submissionOwner`, T-2338, D-22338); existing rows are never re-owned. `submitToRequirement`
 * (T-881, D-180) is the only way in to a requirement's pipeline, behind the quality gates.
 */
@Injectable()
export class VendorPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly candidates: CandidatesService,
    private readonly submissions: SubmissionsService,
    private readonly visibility: VendorVisibilityService,
  ) {}

  /**
   * Whether the vendor must accept the agreement before it can submit (T-1717, D-1710). The text is the version in
   * force; the portal shows it and says who records the acceptance.
   */
  async agreement(vendor: VendorSession): Promise<PortalAgreementResponse> {
    const status = await vendorAgreementStatus(this.prisma, vendor.id);
    const term = await this.prisma.vendorAgreementTerm.findFirst({
      where: { version: status.currentVersion },
      select: {
        body: true,
        createdAt: true,
        pdfFileName: true,
        pdfSizeBytes: true,
      },
    });
    return {
      ...status,
      effectiveFrom: term?.createdAt.toISOString() ?? null,
      required: !status.accepted,
      body: term?.body ?? VENDOR_AGREEMENT_DEFAULT_BODY,
      pdf:
        term?.pdfFileName != null && term.pdfSizeBytes != null
          ? { fileName: term.pdfFileName, sizeBytes: term.pdfSizeBytes }
          : null,
    };
  }

  /** The vendor's own submissions, newest first. `now` decides the India day a payout is eligible on. */
  async list(
    vendor: VendorSession,
    query: ListVendorSubmissionsQuery,
    now: Date = new Date(),
  ): Promise<VendorSubmissionPage> {
    const scope: Prisma.CandidateWhereInput[] = [
      vendorCandidateScope(vendor),
      { archivedAt: null },
    ];
    const filters = [...scope];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const match: Prisma.CandidateWhereInput[] = [
        { name: contains },
        { email: contains },
      ];
      const digits = normalizePhone(query.q) ?? query.q.replace(/\D/g, '');
      if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(query.q)) {
        match.push({ phone: { contains: digits } });
      }
      filters.push({ OR: match });
    }
    const where: Prisma.CandidateWhereInput = { AND: filters };
    // The counts follow the login's scope only (T-2375, D-22375), no search; selected and joined are the Lineups rows they open (T-2508).
    const lineupsAt = (stage: VendorLineupStage) =>
      this.prisma.submission.count({
        where: vendorLineupsWhere(vendor, { stage }),
      });
    const [rows, total, all, selected, joined] = await this.prisma.$transaction(
      [
        this.prisma.candidate.findMany({
          where,
          select: SUBMISSION_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.candidate.count({ where }),
        this.prisma.candidate.count({ where: { AND: scope } }),
        lineupsAt('SELECTED_OR_JOINED'),
        lineupsAt('JOINED'),
      ],
    );
    const facts = await this.pageFacts(vendor, rows, indiaDay(now));
    return {
      items: rows.map((row) => toResponse(row, facts)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      counts: { total: all, selected, joined },
    };
  }

  /** What the rows of one page need beyond themselves, each read once and bound to the session's vendor and agency. */
  private async pageFacts(
    vendor: VendorSession,
    rows: readonly SubmissionRow[],
    today: string,
  ): Promise<SubmissionPageFacts> {
    const [rules, payouts, visibleJobIds, questions, awaitsInvoice] =
      await Promise.all([
        loadPipelineRules(this.prisma, vendor.agencyId),
        this.payoutsOf(
          vendor,
          rows.map((row) => row.id),
          today,
        ),
        this.visibleJobIds(vendor, rows),
        this.questionsOf(vendor, rows),
        joiningsAwaitingInvoice(
          this.prisma,
          vendor,
          rows.flatMap((row) => row.submissions[0]?.joining?.id ?? []),
        ),
      ]);
    return { rules, payouts, visibleJobIds, ...questions, awaitsInvoice };
  }

  /**
   * The custom fields the submit form asked for these candidates (T-2561, D-22561): the form's own list for all of them,
   * and the required-at-submission fields not on it for those whose vendor a job asked them of.
   */
  private async questionsOf(
    vendor: VendorSession,
    rows: readonly SubmissionRow[],
  ): Promise<
    Pick<SubmissionPageFacts, 'asked' | 'required' | 'requiredAskedOf'>
  > {
    if (rows.length === 0) {
      return { asked: [], required: [], requiredAskedOf: new Set() };
    }
    const [asked, required] = await Promise.all([
      applicationFields(this.prisma, vendor.agencyId),
      requiredFields(this.prisma, vendor.agencyId, {
        askOnApplicationForms: false,
      }),
    ]);
    const requiredAskedOf =
      required.length === 0
        ? new Set<string>()
        : await candidatesAskedRequiredFields(
            this.prisma,
            rows.map((row) => row.id),
          );
    return { asked, required, requiredAskedOf };
  }

  /**
   * Which of these candidates' jobs the vendor may see (T-2396): the ids of their latest submissions' requirements
   * that pass `VendorVisibilityService.visibleWhere`, the one rule every portal read of a job goes through (the job
   * list, one job, the JD, submit). A submission's `job` is sent only for these, so it never shows a requirement the
   * vendor's own job list would not. One read per page; none when no candidate is in a pipeline.
   */
  private async visibleJobIds(
    vendor: VendorSession,
    rows: readonly SubmissionRow[],
  ): Promise<Set<string>> {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          row.submissions[0] ? [row.submissions[0].requirement.id] : [],
        ),
      ),
    ];
    return this.visibleRequirementIds(vendor, ids);
  }

  /** Which of these requirement ids the vendor may see in its own job list (T-2396 rule, `visibleWhere`). */
  private async visibleRequirementIds(
    vendor: VendorSession,
    requirementIds: readonly string[],
  ): Promise<Set<string>> {
    const ids = [...new Set(requirementIds)];
    if (ids.length === 0) return new Set();
    const visible = await this.prisma.requirement.findMany({
      where: {
        AND: [{ id: { in: ids } }, await this.visibility.visibleWhere(vendor)],
      },
      select: { id: true },
      take: ids.length,
    });
    return new Set(visible.map((job) => job.id));
  }

  /**
   * The payout summary of each of these candidates, by candidate id (T-2375, D-22375): the live payout, else the latest
   * cancelled one. Only for the main login: a recruiter seat cannot read payouts, so it gets none. The payouts are the
   * session vendor's own (`vendorPayoutPortalScope`), and the candidate ids come from rows already read in scope.
   * `eligible` is the Payouts page's rule on `today` (`payoutStanding`, T-2396).
   */
  private async payoutsOf(
    vendor: VendorSession,
    candidateIds: readonly string[],
    today: string,
  ): Promise<Map<string, VendorSubmissionPayout>> {
    const byCandidate = new Map<string, VendorSubmissionPayout>();
    if (!vendor.isMain || candidateIds.length === 0) return byCandidate;
    const rows = await this.prisma.vendorPayout.findMany({
      where: {
        AND: [
          vendorPayoutPortalScope(vendor.id),
          {
            joining: {
              submission: { candidateId: { in: [...candidateIds] } },
            },
          },
        ],
      },
      select: SUBMISSION_PAYOUT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: PAYOUT_READ_MAX,
    });
    const payouts = await earningsPayouts(this.prisma, rows);
    for (const [i, row] of rows.entries()) {
      const candidateId = row.joining.submission.candidateId;
      const kept = byCandidate.get(candidateId);
      // Newest first: keep the first row, unless it is cancelled and a live one follows.
      if (kept && (kept.status !== 'CANCELLED' || row.status === 'CANCELLED')) {
        continue;
      }
      const { payablePaise, waitsFor } = payoutStanding(payouts[i], today);
      byCandidate.set(candidateId, {
        status: row.status,
        onHold: row.heldAt !== null && row.status === 'DUE',
        dueOn: fromDbDate(row.dueOn),
        paidOn: fromDbDate(row.paidOn),
        eligible: payablePaise > 0,
        waitsFor,
      });
    }
    return byCandidate;
  }

  /** The agency's own questions the submit form asks (T-2511, D-22511): the session vendor's agency only. */
  async form(vendor: VendorSession): Promise<VendorSubmissionFormResponse> {
    return {
      customFields: await applicationFields(this.prisma, vendor.agencyId),
    };
  }

  /**
   * Adds a candidate for the vendor. The candidate has no pipeline entry yet: `submitToRequirement` puts it forward
   * (T-881, D-180). A phone or email that already belongs to one of the caller's own active candidates
   * (`vendorCandidateScope`: the vendor's for the main login, the seat's own for a seat) returns that candidate instead
   * of a second row (T-2478, D-22475 line 10); vendor, seat, credited recruiter, owner and every filled field stay as
   * they are, and only an empty qualification, industry or current company is filled (`fillEmptyProfile`, D-22502), and
   * so is an empty custom field the form asked (`fillEmptyCustomValues`, D-22511). Any other taken phone or email (a staff candidate, another vendor's or another seat's,
   * an archived one) is a 409 with the vendor-safe sentence. A link writes one append-only `vendor_candidate_links` row
   * (candidate, vendor, the login that submitted) in the same transaction, listed in the Audit Center (T-2483, D-22483).
   */
  async submit(
    vendor: VendorSession,
    dto: SubmitCandidateDto,
  ): Promise<VendorSubmissionResponse> {
    const { consent: _consent, customFields, ...fields } = dto;
    const manager = await this.activeOwner(vendor);
    const candidate: CreateCandidateDto = fields;
    const created = await this.prisma.$transaction(async (tx) => {
      // Only an approved vendor may add candidates (T-846, D-295); before the duplicate translation below.
      await assertVendorApproved(tx, vendor.id);
      await assertVendorAgreementCurrent(tx, vendor.id);
      const answers = await applicationAnswers(
        tx,
        vendor.agencyId,
        customFields,
      );
      const existingId = await vendorSafe(() =>
        this.candidates.linkableDuplicate(
          vendor.agencyId,
          candidate.phone,
          candidate.email,
          { AND: [vendorCandidateScope(vendor), { archivedAt: null }] },
          tx,
        ),
      );
      if (existingId) {
        await this.fillEmptyProfile(tx, vendor, existingId, candidate);
        // No member of staff wrote them: the link row below is their trace, as for the profile (T-2511).
        await fillEmptyCustomValues(
          tx,
          existingId,
          vendorCandidateScope(vendor),
          answers,
          null,
        );
        // The link is the trace of this submit, so it is logged (T-2483).
        await tx.vendorCandidateLink.create({
          data: {
            candidateId: existingId,
            vendorId: vendor.id,
            vendorUserId: vendor.userId,
          },
        });
        return { id: existingId };
      }
      // No job yet, so the tree is the vendor's own Manager's (T-2338, D-22338). The recruiter the vendor is mapped
      // to right now is credited for good, whoever owns the candidate (T-1902, D-1735).
      const { owner: candidateOwner, recruiterId } = await this.submissionOwner(
        tx,
        vendor,
        manager,
        vendor.ownerId,
      );
      const added = await vendorSafe(() =>
        this.candidates.create(candidateOwner, candidate, tx, {
          vendorId: vendor.id,
          vendorConsentAt: new Date(),
          submittedByVendorUserId: vendor.userId,
          vendorRecruiterId: recruiterId,
        }),
      );
      // Logged under the owner, like any custom value a new candidate starts with (T-2420).
      await fillEmptyCustomValues(tx, added.id, {}, answers, candidateOwner);
      return { id: added.id };
    });
    return this.findOwn(vendor, created.id);
  }

  /**
   * Fills the linked candidate's empty profile fields with what the vendor sent (T-2502, D-22502). One conditional
   * update per field: the `where` holds the field to empty, so a value staff typed, even at the same moment, is never
   * overwritten. Nothing sent, nothing written.
   */
  private async fillEmptyProfile(
    tx: Prisma.TransactionClient,
    vendor: VendorSession,
    candidateId: string,
    sent: CreateCandidateDto,
  ): Promise<void> {
    for (const field of PROFILE_FIELDS) {
      const value = sent[field];
      if (!value) continue;
      await tx.candidate.updateMany({
        where: {
          AND: [
            { id: candidateId },
            vendorCandidateScope(vendor),
            { archivedAt: null },
            { OR: [{ [field]: null }, { [field]: '' }] },
          ],
        },
        data: { [field]: value },
      });
    }
  }

  /**
   * Puts one of the vendor's own candidates into an assigned requirement's pipeline (T-881, D-180).
   * The quality gates run first, in the API: the candidate must have a resume, experience,
   * location, CTCs and notice period (`gateProblem`), and the requirement's pre-screening answers
   * must pass (D-161, through `SubmissionsService.createScreened`), and so must the client's own
   * submission fields (T-2457a, D-22502: 400 `CLIENT_FIELDS_MISSING` / `CLIENT_FIELDS_INVALID`, on
   * published jobs too). Any failure is a 400 that
   * names what is missing and leaves nothing behind. The pipeline entry and the answers are one
   * transaction.
   */
  async submitToRequirement(
    vendor: VendorSession,
    id: string,
    dto: SubmitToRequirementDto,
  ): Promise<VendorSubmissionResponse> {
    await this.findOwn(vendor, id);
    const manager = await this.activeOwner(vendor);
    await this.prisma.$transaction(async (tx) => {
      // Only an approved vendor may put candidates forward (T-846, D-295).
      await assertVendorApproved(tx, vendor.id);
      await assertVendorAgreementCurrent(tx, vendor.id);
      // Visible to this vendor (assigned or published, D-210). An assigned job must also be inside
      // its manager's scope; a published one is open to every vendor whichever Manager owns it.
      // One sentence for every other case, so an id never reveals another vendor's job or a job's
      // state (D-051).
      const shared = await tx.requirement.findFirst({
        where: {
          AND: [
            { id: dto.requirementId },
            await this.visibility.visibleWhere(vendor),
          ],
        },
        select: {
          id: true,
          publishedToVendors: true,
          showClientName: true,
          client: { select: { managerId: true, name: true } },
        },
      });
      if (!shared) throw new BadRequestException(REQUIREMENT_UNAVAILABLE);
      if (!shared.publishedToVendors) {
        const inScope = await tx.requirement.findFirst({
          where: { AND: [{ id: shared.id }, requirementScope(manager)] },
          select: { id: true },
        });
        if (!inScope) throw new BadRequestException(REQUIREMENT_UNAVAILABLE);
      }
      // Still the vendor's own and live, read in the transaction: `createScreened` skips its candidate scope on it.
      const row = await tx.candidate.findFirst({
        where: {
          AND: [{ id }, vendorCandidateScope(vendor), { archivedAt: null }],
        },
        select: GATE_SELECT,
      });
      if (!row) throw new NotFoundException();
      const problem = gateProblem(row);
      if (problem) throw new BadRequestException(problem);
      // The agency's required-at-submission fields filled in the same form (T-2406, D-22406), written before
      // `createScreened` checks them, so a refusal there undoes them too.
      if (dto.customFields && Object.keys(dto.customFields).length > 0) {
        await this.writeRequiredFields(
          tx,
          vendor.agencyId,
          id,
          dto.customFields,
        );
      }
      // The job's managing Manager's tree decides who may own the entry (T-2338, D-22338).
      const { owner } = await this.submissionOwner(
        tx,
        vendor,
        manager,
        shared.client.managerId,
        { id },
      );
      await this.submissions.createScreened(
        owner,
        {
          candidateId: id,
          requirementId: shared.id,
          answers: dto.answers,
          clientFieldAnswers: dto.clientFieldAnswers,
        },
        {
          db: tx,
          note: vendorSubmitNote(vendor.name),
          hideKnockout: true,
          askClientFields: true,
          // On a confidential job the vendor saw the questions with the name masked (`maskedClientFields`, T-2502).
          hiddenClientName: shared.showClientName
            ? undefined
            : shared.client.name,
          // The vendor's own candidate (read above), which its recruiter may own while the Manager owns the entry.
          candidateChecked: true,
          // The job was proved against the Manager above; a recruiter owner is never assigned to it, so only the
          // scope is skipped and the agency's required fields still apply (T-2338).
          requirementChecked: shared.publishedToVendors
            ? true
            : owner.id === manager.id
              ? false
              : 'scope',
        },
      );
    });
    return this.findOwn(vendor, id);
  }

  /**
   * Merges the values a vendor sent for the agency's required-at-submission fields into its candidate (T-2406,
   * D-22406). Checked against those fields only: any other id, optional or hidden, is refused like an archived field
   * (400 "This field no longer exists."), so a vendor never writes the rest of the agency's custom fields. The row is
   * locked first, like `CandidatesService.update`, so a staff edit at the same time is never overwritten.
   */
  private async writeRequiredFields(
    tx: Prisma.TransactionClient,
    agencyId: string,
    candidateId: string,
    input: Record<string, unknown>,
  ): Promise<void> {
    const defs = await requiredFields(tx, agencyId);
    const changes = normalizeCustomChanges(defs, input);
    const [locked] = await tx.$queryRaw<{ customFields: Prisma.JsonValue }[]>`
      SELECT "customFields" FROM "candidates"
      WHERE "id" = ${candidateId} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!locked) throw new NotFoundException();
    await tx.candidate.update({
      where: { id: candidateId },
      data: { customFields: applyCustomChanges(locked.customFields, changes) },
    });
  }

  /** The vendor's own caps and usage, for the submit screen (T-880, D-248). */
  limits(vendor: VendorSession): Promise<VendorCapsResponse> {
    return vendorCaps(this.prisma, vendor.id);
  }

  /** The vendor's own review: stage and each step's result, nothing staff wrote (T-846, D-295). */
  async verification(
    vendor: VendorSession,
  ): Promise<PortalVerificationResponse> {
    const [row, onboardingState] = await Promise.all([
      this.prisma.vendor.findUniqueOrThrow({
        where: { id: vendor.id },
        select: {
          vendorType: true,
          verificationStatus: true,
          verificationSteps: { select: { step: true, status: true } },
        },
      }),
      // The session's own vendor id only (T-1260, D-652): another vendor's state can never be asked for.
      vendorOnboardingState(this.prisma, vendor.id),
    ]);
    // A vendor row is never a Draft; the check narrows the type.
    if (onboardingState === null || onboardingState === 'DRAFT')
      throw new NotFoundException();
    return {
      vendorType: row.vendorType,
      status: row.verificationStatus,
      onboardingState,
      steps: VENDOR_VERIFICATION_STEPS.map((step) => ({
        step,
        status:
          row.verificationSteps.find((s) => s.step === step)?.status ??
          'PENDING',
      })),
      submission:
        row.verificationStatus === 'NOT_SUBMITTED'
          ? await submissionCheck(this.prisma, vendor.id, row.vendorType)
          : null,
    };
  }

  /**
   * The vendor's Submit for approval (T-2067, D-2290): main login only (the controller is closed to seats). Under the
   * vendor row lock it checks the vendor is still Not submitted (409), every document of its type is sent or accepted
   * and the agreement in force is accepted, then every identity number of its type is typed in (T-2340) (409 naming
   * what is missing), then moves it to Pending review with a
   * SUBMITTED log row whose actor is null (the vendor), and tells staff once (T-2089). Staff review starts from there.
   */
  async submitForApproval(
    vendor: VendorSession,
  ): Promise<PortalVerificationResponse> {
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        { verificationStatus: string; vendorType: 'FREELANCER' | 'AGENCY' }[]
      >`SELECT "verificationStatus", "vendorType" FROM "vendors"
        WHERE "id" = ${vendor.id} AND "archivedAt" IS NULL FOR UPDATE`;
      if (!row) throw new NotFoundException();
      if (row.verificationStatus !== 'NOT_SUBMITTED') {
        throw new ConflictException(ALREADY_SUBMITTED);
      }
      const check = await submissionCheck(tx, vendor.id, row.vendorType);
      const missing = check.documents.filter((d) => !d.ready);
      if (missing.length > 0) {
        throw new ConflictException(
          `Upload ${missing.map((d) => d.label).join(', ')} before you submit for approval.`,
        );
      }
      if (!check.agreementAccepted) {
        throw new ConflictException(VENDOR_AGREEMENT_REQUIRED);
      }
      // T-2340 (D-22340): the numbers of the vendor's type are typed in too.
      const untyped = check.identity.filter((i) => !i.ready);
      if (untyped.length > 0) {
        throw new ConflictException(
          `Enter ${untyped.map((i) => i.label).join(', ')} under Your details before you submit for approval.`,
        );
      }
      await tx.vendor.update({
        where: { id: vendor.id },
        data: { verificationStatus: 'PENDING_REVIEW' },
      });
      await tx.vendorVerificationEvent.create({
        data: {
          vendorId: vendor.id,
          kind: 'SUBMITTED',
          fromStatus: 'NOT_SUBMITTED',
          toStatus: 'PENDING_REVIEW',
          actorId: null,
        },
      });
      await notifyVendorOnboarding(tx, vendor.id, 'SUBMITTED');
    });
    return this.verification(vendor);
  }

  /** The vendor's own specialties, cities and capacity: only these three columns are selected (T-960, D-408). */
  profile(vendor: VendorSession): Promise<PortalProfileResponse> {
    return this.prisma.vendor.findUniqueOrThrow({
      where: { id: vendor.id },
      select: {
        specialties: true,
        preferredCities: true,
        sourcingCapacity: true,
      },
    });
  }

  /**
   * Who owns a new vendor candidate or submission (T-2338, D-22338), read inside the caller's transaction. The
   * recruiter the vendor is mapped to right now (`vendors.recruiterId`; a running cover already points it at the
   * covering recruiter, T-2315). That person is taken only while unarchived, in the vendor's agency, a TL or Recruiter and inside the reporting tree of `treeManagerId`
   * (`peopleScope`), and, with a candidate, able to work it (`candidateCreditScope`). Otherwise `manager`, the
   * vendor's Manager, exactly as before. Rows already created are never re-owned. `recruiterId` is the mapping to
   * stamp on a new candidate (D-1735), whoever ends up owning it.
   */
  private async submissionOwner(
    tx: Prisma.TransactionClient,
    vendor: VendorSession,
    manager: { id: string; role: Role; agencyId: string },
    treeManagerId: string,
    candidate?: { id: string },
  ): Promise<{
    owner: { id: string; role: Role; agencyId: string };
    recruiterId: string | null;
  }> {
    const mapped = await tx.vendor.findUnique({
      where: { id: vendor.id },
      select: { recruiterId: true },
    });
    const recruiterId = mapped?.recruiterId ?? null;
    if (recruiterId === null || recruiterId === manager.id)
      return { owner: manager, recruiterId };
    const tree = await tx.user.findFirst({
      where: {
        id: treeManagerId,
        agencyId: vendor.agencyId,
        archivedAt: null,
        role: { in: [...MANAGEMENT_ROLES] },
      },
      select: { id: true, role: true, agencyId: true },
    });
    if (!tree) return { owner: manager, recruiterId };
    const person = await tx.user.findFirst({
      where: {
        AND: [
          {
            id: recruiterId,
            agencyId: vendor.agencyId,
            archivedAt: null,
            role: { in: [...MANAGER_ASSIGNABLE_ROLES] },
          },
          peopleScope(tree),
        ],
      },
      select: { id: true, role: true, agencyId: true, reportsToId: true },
    });
    if (!person) return { owner: manager, recruiterId };
    if (candidate) {
      const workable = await tx.candidate.findFirst({
        where: { AND: [{ id: candidate.id }, candidateCreditScope(person)] },
        select: { id: true },
      });
      if (!workable) return { owner: manager, recruiterId };
    }
    return { owner: person, recruiterId };
  }

  /**
   * The staff member who manages the vendor, read fresh: a candidate must never be created or put
   * forward under someone who left or was demoted, because only the Owner could see it (D-041).
   * Archive and demotion are refused while the person owns a vendor (T-711), so this is the
   * backstop for data that predates that rule. It is also the fallback owner of every new vendor row (D-22338).
   */
  private async activeOwner(vendor: VendorSession) {
    const owner = await this.prisma.user.findFirst({
      where: {
        id: vendor.ownerId,
        agencyId: vendor.agencyId,
        archivedAt: null,
        role: { in: [...MANAGEMENT_ROLES] },
      },
      select: { id: true, role: true, agencyId: true },
    });
    if (!owner) throw new ConflictException(SUBMISSIONS_UNAVAILABLE);
    return owner;
  }

  /**
   * Stores the resume of one of the vendor's own submissions (T-301 checks: PDF/DOC/DOCX by
   * extension and magic bytes, 2 MB). 404 for anyone else's candidate.
   */
  async uploadResume(
    vendor: VendorSession,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<CandidateResumeResponse> {
    await this.findOwn(vendor, id);
    return this.candidates.storeResume(id, file);
  }

  /** One of the vendor's own non-archived submissions, or 404. */
  /**
   * The vendor-visible status history of one of the vendor's candidates (T-1903, D-1736): the stage log of the
   * candidate's latest live submission mapped by `vendorCandidateStatus`, steps with no vendor status left out and
   * a repeat of the same status folded in. No staff, job, client or note is selected. The log of one submission is
   * short, so it is read whole (the newest `HISTORY_READ_MAX` rows) and the page is cut from the mapped list.
   */
  async statusHistory(
    vendor: VendorSession,
    id: string,
    query: PaginationQuery,
  ): Promise<VendorStatusHistoryPage> {
    const candidate = await this.prisma.candidate.findFirst({
      where: {
        AND: [{ id }, vendorCandidateScope(vendor), { archivedAt: null }],
      },
      select: {
        submissions: {
          where: LIVE_SUBMISSION,
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: {
            stage: true,
            status: true,
            rejectionReason: { select: { vendorStatus: true } },
            stageChanges: {
              // The newest rows, so a log past the cap loses its oldest steps and never the current one.
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: HISTORY_READ_MAX,
              select: { toStage: true, createdAt: true },
            },
          },
        },
      },
    });
    if (!candidate) throw new NotFoundException(NOT_FOUND);
    const submission = candidate.submissions[0];
    const steps: VendorStatusStep[] = [];
    const changes = [...(submission?.stageChanges ?? [])].reverse();
    changes.forEach((change, index) => {
      const isLast = index === changes.length - 1;
      const ended = isLast && submission?.stage === 'DROPPED';
      const status = vendorCandidateStatus(
        change.toStage,
        ended ? (submission.rejectionReason?.vendorStatus ?? null) : null,
        ended ? submission.status : null,
      );
      if (status === null || steps[steps.length - 1]?.status === status) return;
      steps.push({
        status,
        label: VENDOR_CANDIDATE_STATUS_LABEL[status],
        at: change.createdAt.toISOString(),
      });
    });
    steps.reverse();
    const start = (query.page - 1) * query.pageSize;
    return {
      items: steps.slice(start, start + query.pageSize),
      total: steps.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The vendor's own Lineups (T-2471, D-22471): its candidates after the interview, most recently changed first. The
   * main login also gets its own payout per row (the latest payout not cancelled in `vendorPayoutPortalScope`, amount
   * plus adjustment) with that payout's stored due day and days left while it is DUE (T-2496; a paid one has none), and
   * the payment days of its terms on
   * the joining day (the agreement version in force, else the standard terms); a recruiter seat gets null for all of
   * them and no payout is read for it (D-22375). Every login gets the EMP ID and last working day of its own
   * candidates' joinings, the Replacement label and the row's Date (the staff Lineups rule, `lineupDateOf`), with no
   * fee or money (T-2496, D-22496). A row the vendor put forward itself keeps its job after the job is closed, filled or
   * unshared, and a placement that joined keeps its DOJ after a drop (T-2502, D-22502); a job staff placed the candidate
   * on and never shared stays hidden (T-2396). The Reference is the vendor's own login or company (`referenceOf`), and a
   * percent-of-fee placement with no payout yet says so to the main login (`joiningsAwaitingInvoice`, T-2561, D-22561).
   */
  async lineups(
    vendor: VendorSession,
    query: ListVendorLineupsQuery,
    now: Date = new Date(),
  ): Promise<VendorLineupPage> {
    const where = vendorLineupsWhere(vendor, query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.submission.findMany({
        where,
        select: LINEUP_SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.submission.count({ where }),
    ]);
    const rules = await loadPipelineRules(this.prisma, vendor.agencyId);
    const visible = await this.visibleRequirementIds(
      vendor,
      rows.map((row) => row.requirement.id),
    );
    const joiningIds = rows.flatMap((row) =>
      row.joining ? [row.joining.id] : [],
    );
    const reads = vendor.isMain && rows.length > 0;
    const [payouts, versions] = reads
      ? await Promise.all([
          joiningIds.length === 0
            ? Promise.resolve([])
            : this.prisma.vendorPayout.findMany({
                where: {
                  AND: [
                    vendorPayoutPortalScope(vendor.id),
                    { joiningId: { in: joiningIds } },
                    { status: { not: 'CANCELLED' } },
                  ],
                },
                distinct: ['joiningId'],
                orderBy: [
                  { joiningId: 'asc' },
                  { createdAt: 'desc' },
                  { id: 'desc' },
                ],
                select: {
                  id: true,
                  joiningId: true,
                  amountPaise: true,
                  adjustmentPaise: true,
                },
              }),
          paymentDaysVersions(this.prisma, vendor.id),
        ])
      : [[], []];
    // The Replacement label and the Date for every login, no money (D-22496); the rows and joinings are this
    // login's own (`vendorCandidateScope`), so the reads are bounded by them.
    const [replaced, outcomes, moves, marks, awaits] = await Promise.all([
      replacedJoiningIds(this.prisma, joiningIds),
      latestPostInterviewChanges(this.prisma, rows),
      latestStageMoves(this.prisma, rows),
      vendorLineupMarks(this.prisma, rows),
      // The main login only: a seat reads no payout (T-2561).
      joiningsAwaitingInvoice(this.prisma, vendor, joiningIds),
    ]);
    const today = indiaDay(now);
    // The Payouts page's own status and due day (T-2507), so the two pages cannot disagree.
    const standings = await readPayoutStandings(
      this.prisma,
      vendorPayoutPortalScope(vendor.id),
      payouts.map((p) => p.id),
      today,
    );
    const payoutBy = new Map(
      payouts.map((p) => [
        p.joiningId,
        {
          amountPaise: p.amountPaise + p.adjustmentPaise,
          standing: standings.get(p.id),
        },
      ]),
    );
    const items = rows.map((row): VendorLineupRow => {
      const joinedOn = row.joining ? fromDbDate(row.joining.joiningDate) : null;
      const round = row.interviews[0];
      const payout =
        vendor.isMain && row.joining ? payoutBy.get(row.joining.id) : undefined;
      const dueOn = payout?.standing?.payableOn ?? null;
      return {
        id: row.id,
        candidateId: row.candidate.id,
        name: row.candidate.name,
        phone: row.candidate.phone,
        currentLocation: row.candidate.currentLocation,
        lineupDate: lineupDateOf(outcomes.get(row.id)?.at, moves.get(row.id)),
        interviewAt: round ? round.scheduledAt.toISOString() : null,
        interviewTimeSet: round?.timeSet ?? true,
        job:
          visible.has(row.requirement.id) || marks.submitted.has(row.id)
            ? {
                title: row.requirement.title,
                code: row.requirement.code,
                clientName: clientNameOf(row.requirement),
              }
            : null,
        stage: row.stage,
        stageLabel: stageName(rules, row.stage),
        status: row.status,
        postInterviewStatus: row.postInterviewStatus,
        droppedAs:
          row.stage === 'DROPPED'
            ? vendorCandidateStatus(
                row.stage,
                row.rejectionReason?.vendorStatus ?? null,
                row.status,
              )
            : null,
        joiningDate: lineupJoiningDate(row, marks.joined.has(row.id)),
        employeeCode: row.joining?.employeeCode ?? null,
        lastWorkingDay: fromDbDate(row.joining?.lastWorkingDay ?? null),
        replacement: row.joining !== null && replaced.has(row.joining.id),
        vendorRemark: row.vendorRemark,
        managerRemark: row.managerRemark,
        reference: referenceOf(
          row.candidate.submittedByVendorUser,
          vendor.name,
        ),
        payoutAwaitsInvoice: awaits.has(row.joining?.id ?? ''),
        payoutPaise: payout?.amountPaise ?? null,
        payoutBucket: payout?.standing?.bucket ?? null,
        payoutPayablePaise: payout?.standing?.payablePaise ?? null,
        payoutExpectedPaise: payout?.standing?.expectedPaise ?? null,
        payoutWaitsFor: payout?.standing?.waitsFor ?? null,
        dueOn,
        dueInDays: dueInDaysFrom(today, dueOn),
        paymentDays: vendor.isMain
          ? paymentDaysOn(
              versions,
              row.candidate.vendor?.payoutDays,
              joinedOn ?? today,
            )
          : null,
      };
    });
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /**
   * `PATCH /vendor-portal/submissions/:id/reference-remark` (T-2471): the vendor's remark by reference on one of its
   * own live submissions (`vendorCandidateScope`; another vendor's, or one staff added, is 404). Trimmed; null clears.
   * Writes only `vendorRemark` (T-2480, D-22480), so the staff owner's `referenceRemark` is never overwritten.
   */
  async setReferenceRemark(
    vendor: VendorSession,
    id: string,
    dto: SetLineupRemarkDto,
  ): Promise<void> {
    const own = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id },
          { candidate: vendorCandidateScope(vendor) },
          LIVE_SUBMISSION,
        ],
      },
      select: { id: true },
    });
    if (!own) throw new NotFoundException(NOT_FOUND);
    await this.prisma.submission.update({
      where: { id },
      data: { vendorRemark: dto.remark ?? null },
    });
  }

  private async findOwn(
    vendor: VendorSession,
    id: string,
  ): Promise<VendorSubmissionResponse> {
    const row = await this.prisma.candidate.findFirst({
      where: {
        AND: [{ id }, vendorCandidateScope(vendor), { archivedAt: null }],
      },
      select: SUBMISSION_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(
      row,
      await this.pageFacts(vendor, [row], indiaDay(new Date())),
    );
  }
}
