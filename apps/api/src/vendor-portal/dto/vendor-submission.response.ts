import {
  APPLICATION_CALL_STATUSES,
  STAGES,
  VENDOR_CANDIDATE_STATUSES,
  VENDOR_PAYOUT_STATUSES,
  VENDOR_PAYOUT_WAITS,
  type ApplicationCallStatus,
  type CustomFieldValue,
  type Page,
  type Stage,
  type VendorCandidateStatus,
  type VendorPayoutStatus,
  type VendorPayoutWait,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ApplicationFieldResponse } from '../../custom-fields/dto/application-field.response.js';
import { CandidateResumeResponse } from '../../candidates/dto/candidate-resume.response.js';

/** Why a candidate was dropped, in the words the agency chose for vendors (T-882, F-149). Never the staff-facing reason name, no staff, client or job. */
export class VendorRejection {
  @ApiProperty()
  vendorFeedback: string;
}

/**
 * The payout raised for a candidate's placement, as its status timeline needs it (T-2375, D-22375): the state and the
 * two days only. No amount, rate, client or staff: the Payouts page (`GET /vendor-portal/payouts`) has the money.
 */
export class VendorSubmissionPayout {
  @ApiProperty({ enum: VENDOR_PAYOUT_STATUSES })
  status: VendorPayoutStatus;

  /** A `DUE` payout that is on hold, so not payable yet. No reason is shown. */
  @ApiProperty()
  onHold: boolean;

  @ApiProperty({ example: '2026-12-03' })
  dueOn: string;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-05' })
  paidOn: string | null;

  /**
   * Whether any of it is due or overdue by the Payouts page's own rule (T-2396; `payoutStanding`, the buckets of
   * `GET /vendor-portal/payouts/earnings`): not on hold, and released by the client's payment where the payout waits
   * for one. False while it is only expected, on hold, paid or cancelled.
   */
  @ApiProperty()
  eligible: boolean;

  /** What the part not due yet waits for, as on the Payouts page (T-2508); null when nothing waits. */
  @ApiProperty({ enum: VENDOR_PAYOUT_WAITS, nullable: true })
  waitsFor: VendorPayoutWait | null;
}

/**
 * The job a candidate was put forward for, as the vendor may see it (T-2396): the title, the human code and the
 * client's name only when the requirement shows it (`clientNameOf`, the vendor job list's rule), else null
 * ("Confidential Client" in the portal). No fee, staff, status or other vendor.
 */
export class VendorSubmissionJob {
  @ApiProperty()
  title: string;

  /** Human code, shown as REQ-0001. */
  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty({ type: String, nullable: true })
  clientName: string | null;
}

/**
 * One of the agency's questions the vendor was asked, with the candidate's current answer (T-2561, D-22561). A field
 * neither the form nor the candidate's job asked is never sent, not even its label.
 */
export class VendorSubmissionField extends ApplicationFieldResponse {
  @ApiProperty({
    nullable: true,
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      { type: 'array', items: { type: 'string' } },
    ],
  })
  value: CustomFieldValue | null;
}

/**
 * One candidate a vendor submitted, as that vendor sees it (T-701, D-040). It carries nothing
 * about staff or other vendors: only the details the vendor entered, the pipeline `stage`, the job
 * it was put forward for (`job`, T-2396) and the staff `remark` meant for the vendor.
 */
export class VendorSubmissionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  /** Total experience in whole months. */
  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  currentCtcPaise: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedCtcPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  /** Qualification (T-2561). */
  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  /** Industry (T-2561). */
  @ApiProperty({ type: String, nullable: true })
  sector: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  /**
   * The live questions of the vendor form in form order, each with its answer or null, then the answered
   * required-at-submission fields the vendor's put-forward asked (T-2561).
   */
  @ApiProperty({ type: [VendorSubmissionField] })
  customFields: VendorSubmissionField[];

  /** The resume the vendor uploaded, or null until it is. */
  @ApiProperty({ type: CandidateResumeResponse, nullable: true })
  resume: CandidateResumeResponse | null;

  /**
   * The read-only status the vendor sees (T-1903, D-1736): Scheduled, Done, Selected, Rejected, Not interested, Joining
   * or Dropped. Null while the agency has not reached one of those (still "Submitted").
   */
  @ApiProperty({ enum: VENDOR_CANDIDATE_STATUSES, nullable: true })
  status: VendorCandidateStatus | null;

  /** The words for `status`; null while `status` is null. */
  @ApiProperty({ type: 'string', nullable: true })
  statusLabel: string | null;

  /**
   * Where the candidate is in the pipeline: the stage of their most recently changed submission,
   * or null while they are in no pipeline (saved, not put forward for a job yet).
   */
  @ApiProperty({ enum: STAGES, nullable: true })
  stage: Stage | null;

  /**
   * The latest call status staff logged on that same submission (T-2528, D-22523), the one Partner applications shows;
   * while `stage` is null, the candidate's own latest call (T-2561, D-22561). Null while nobody has called. Never who
   * called or picked, when, the note or the call log.
   */
  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  callStatus: ApplicationCallStatus | null;

  /**
   * The job of that same submission (T-2396), only when it is one the vendor may see in its own job list
   * (`VendorVisibilityService.visibleWhere`). Null while `stage` is null, and for a requirement that is not shared
   * with the vendor, or no longer open to it: staff may place a vendor's candidate on any job.
   */
  @ApiProperty({ type: VendorSubmissionJob, nullable: true })
  job: VendorSubmissionJob | null;

  /** The agency's name for `stage` (T-836a), else the default name; null while `stage` is null. */
  @ApiProperty({ type: 'string', nullable: true })
  stageLabel: string | null;

  /** Why the candidate was dropped, only while the latest submission is Dropped with a reason; else null. */
  @ApiProperty({ type: VendorRejection, nullable: true })
  rejection: VendorRejection | null;

  /** A message from staff for the vendor, or null. */
  @ApiProperty({ type: String, nullable: true })
  remark: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  submittedAt: string;

  /** The day the candidate joined (DOJ, T-2468), `YYYY-MM-DD`; null until the latest submission is Joined. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  joiningDate: string | null;

  /**
   * The payout of the candidate's placement (T-2375, D-22375): the live one, else the latest cancelled one. Null while
   * none was raised, and always null for a recruiter seat, which cannot read payouts (403 on `/vendor-portal/payouts`).
   */
  @ApiProperty({ type: VendorSubmissionPayout, nullable: true })
  payout: VendorSubmissionPayout | null;

  /**
   * True while the payout of the latest submission's joining has no amount because it is a share of the fee and the client
   * is not invoiced yet (T-2561). No amount, percent or fee; always false for a recruiter seat.
   */
  @ApiProperty()
  payoutAwaitsInvoice: boolean;
}

/**
 * How many candidates and Lineups rows the signed-in vendor login has in all (T-2375, D-22375): the main login's are the vendor's, a
 * recruiter seat's are its own. They follow the login's scope only, never the list's search or page.
 */
export class VendorSubmissionCounts {
  /** Every candidate submitted. */
  @ApiProperty({ type: 'integer' })
  total: number;

  /** Lineups rows at Selected or Joined now, the rows of `GET /vendor-portal/submissions/lineups?stage=SELECTED_OR_JOINED` (T-2508). */
  @ApiProperty({ type: 'integer' })
  selected: number;

  /** Lineups rows at Joined now, the rows of `?stage=JOINED`. */
  @ApiProperty({ type: 'integer' })
  joined: number;
}

/** One step of a candidate's vendor-visible status history (T-1903). */
export class VendorStatusStep {
  @ApiProperty({ enum: VENDOR_CANDIDATE_STATUSES })
  status: VendorCandidateStatus;

  @ApiProperty()
  label: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

/** The status history, newest first. */
export class VendorStatusHistoryPage implements Page<VendorStatusStep> {
  @ApiProperty({ type: [VendorStatusStep] })
  items: VendorStatusStep[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class VendorSubmissionPage implements Page<VendorSubmissionResponse> {
  @ApiProperty({ type: [VendorSubmissionResponse] })
  items: VendorSubmissionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over all the login's candidates, whatever the search or page (T-2375). */
  @ApiProperty({ type: VendorSubmissionCounts })
  counts: VendorSubmissionCounts;
}

/** What the submit form asks beyond the fixed fields (T-2511, D-22511): the agency's own questions, in form order. */
export class VendorSubmissionFormResponse {
  @ApiProperty({ type: [ApplicationFieldResponse] })
  customFields: ApplicationFieldResponse[];
}
