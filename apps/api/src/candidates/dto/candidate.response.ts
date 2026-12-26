import {
  CANDIDATE_GENDERS,
  CANDIDATE_SOURCES,
  CONTACT_OUTCOMES,
  REPROCESS_DROP_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  type CandidateGender,
  type CandidateSource,
  type ContactOutcome,
  type CustomFieldValue,
  type Page,
  type ReprocessDropStatus,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CandidateResumeResponse } from './candidate-resume.response.js';

/** A candidate's newest contact in the list (T-2458): what came of it and when. */
export class CandidateLastContact {
  @ApiProperty({ enum: CONTACT_OUTCOMES })
  outcome: ContactOutcome;

  /** The recruiter's note on that contact, the reason of the status (T-2467); null when none was written. */
  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A candidate's newest live submission the caller can see, in the list (T-2467, D-22467). */
export class CandidateLatestSubmission {
  /** The submission itself, so the row can open its card (T-2510). */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  requirementTitle: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The status within the stage, as on the board (T-2508); null when it has none. */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  status: SubmissionStatus | null;

  /** How many live submissions the caller can see for this candidate, this one included (the list shows `+N`). */
  @ApiProperty({ minimum: 1 })
  count: number;
}

/** The recruiter in charge of a candidate. */
export class CandidateOwnerSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The partner agency that submitted a candidate (T-307). Staff only; vendors never see this class. */
export class CandidateVendorSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as VEN-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The recruiter seat of the vendor that added a candidate (T-1140, D-432). Staff only. */
export class CandidateVendorSeat {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The job a candidate was dropped from (T-2358). */
export class CandidateDropJob {
  /** The requirement id: the same job stays blocked until `reprocessFrom` (D-1727). */
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as REQ-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty()
  clientName: string;
}

/**
 * Why a candidate is in the Not interested view (T-2358, D-22358): their newest drop, a dropped submission or a
 * Not interested call, whichever is later.
 */
export class CandidateDropResponse {
  /** `CALL`: the newest call outcome was Not interested; `SUBMISSION`: a submission was dropped. */
  @ApiProperty({ enum: ['CALL', 'SUBMISSION'] })
  source: 'CALL' | 'SUBMISSION';

  /** The dropped status; a call is always `NOT_INTERESTED`. */
  @ApiProperty({ enum: REPROCESS_DROP_STATUSES })
  status: ReprocessDropStatus;

  /** The rejection reason of a submission, or the note of a call. */
  @ApiProperty({ type: String, nullable: true })
  detail: string | null;

  /** When the drop happened: the stage-log row that dropped the submission, or the call. */
  @ApiProperty({ type: String, format: 'date-time' })
  droppedAt: string;

  /**
   * The India day the candidate can be processed again. A dropped submission: `droppedAt` + `SAME_JOB_BLOCK_DAYS` (30,
   * D-1727), for the same job only; other jobs are open at once. A Not interested call: `droppedAt` +
   * `REENGAGE_COOLDOWN_DAYS` (90, D-185), the contact cool-down (T-2409). Never earlier than `contactBlockedUntil`.
   */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-26' })
  reprocessFrom: string;

  /**
   * Set when the newest call was Not interested: the India day a new contact is allowed again (the call +
   * `REENGAGE_COOLDOWN_DAYS`, D-185). Until then every job is closed, because adding to a job needs a new Interested
   * contact, which the API refuses with a 409 (T-2405). `reprocessFrom` is never earlier. Null otherwise.
   */
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-02-24',
  })
  contactBlockedUntil: string | null;

  /** The job they were dropped from; null for a call. */
  @ApiProperty({ type: CandidateDropJob, nullable: true })
  job: CandidateDropJob | null;
}

/** A candidate, in the list and as the body of every write. */
export class CandidateResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as CAND-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  /** Total experience in whole months. */
  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  currentCtcPaise: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedCtcPaise: number | null;

  /** 0 = can join at once. */
  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  /** Comma-separated skills (T-1713). */
  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: Boolean, nullable: true })
  ownsTwoWheeler: boolean | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** `YYYY-MM-DD` (T-1647). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  dateOfBirth: string | null;

  @ApiProperty({ enum: CANDIDATE_GENDERS, nullable: true })
  gender: CandidateGender | null;

  @ApiProperty({ type: String, nullable: true })
  sector: string | null;

  /** Where the candidate came from (T-2056); null = not recorded. */
  @ApiProperty({ enum: CANDIDATE_SOURCES, nullable: true })
  source: CandidateSource | null;

  /** Who the CV was shared with; null = not shared. */
  @ApiProperty({ type: String, nullable: true })
  cvSharedWith: string | null;

  /**
   * Values of the agency's custom fields, field id to value (T-845, F-112). Includes values of archived fields; the
   * forms show only live fields (`GET /candidate-fields`).
   */
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
    },
  })
  customFields: Record<string, CustomFieldValue>;

  /** The vendor that submitted this candidate, or null for one staff added (T-307, D-040). */
  @ApiProperty({ type: CandidateVendorSummary, nullable: true })
  vendor: CandidateVendorSummary | null;

  /**
   * The internal recruiter credited with this vendor application (T-1902, D-1735): the recruiter the vendor was mapped
   * to when it submitted the candidate. Null for staff candidates and unmapped vendors; never changed by a re-mapping.
   */
  @ApiProperty({ type: CandidateVendorSeat, nullable: true })
  vendorRecruiter: CandidateVendorSeat | null;

  /**
   * The vendor's recruiter seat that added this candidate. Owner and Manager only (a seat's name is the vendor's staff,
   * T-1140, D-432): null for every other role, for staff candidates and for the vendor's main login.
   */
  @ApiProperty({ type: CandidateVendorSeat, nullable: true })
  vendorSeat: CandidateVendorSeat | null;

  /** A message from staff to the vendor, shown in the vendor's "My submissions". Only on a vendor's candidate. */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

  /** The current resume; the file itself is `GET /candidates/:id/resume`. */
  @ApiProperty({ type: CandidateResumeResponse, nullable: true })
  resume: CandidateResumeResponse | null;

  @ApiProperty({ type: CandidateOwnerSummary })
  owner: CandidateOwnerSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  /** Only in the Not interested view (`GET /candidates?notInterested=true`, T-2358): the newest drop. */
  @ApiPropertyOptional({ type: CandidateDropResponse, nullable: true })
  drop?: CandidateDropResponse | null;

  /** Only in the list (`GET /candidates`, T-2458): the newest contact's outcome and when; null when never contacted. */
  @ApiPropertyOptional({ type: CandidateLastContact, nullable: true })
  lastContact?: CandidateLastContact | null;

  /** Only in the list (`GET /candidates`, T-2467): the newest live submission the caller can see; null when none. */
  @ApiPropertyOptional({ type: CandidateLatestSubmission, nullable: true })
  latestSubmission?: CandidateLatestSubmission | null;

  /** Only in the list (`GET /candidates`, T-2476): a live submission the caller can see is not Dropped or Joined. */
  @ApiPropertyOptional({ type: Boolean })
  inPipeline?: boolean;

  /**
   * Only in the list and `GET /candidates/:id` (T-2507, T-2529): false when the caller may read this candidate but not
   * change it (archived, or outside `candidateWriteScope`, such as a colleague's candidate a recruiter has a live
   * submission on, or a vendor candidate a recruiter works for the vendor's Manager, D-22338a).
   */
  @ApiPropertyOptional({ type: Boolean })
  canEdit?: boolean;

  /**
   * Only in the list (T-2548): false when `POST /candidates/:id/contacts` would refuse this caller whatever the outcome is
   * (not theirs to change, a partner agency's, on a job and already Interested, do not contact, someone else's cool-down).
   */
  @ApiPropertyOptional({ type: Boolean })
  canContact?: boolean;
}

export class CandidatePage implements Page<CandidateResponse> {
  @ApiProperty({ type: [CandidateResponse] })
  items: CandidateResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A candidate that already has the phone number or email, and that the caller can see. */
export class CandidateMatch {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

/**
 * Whether a phone number or email is taken, by any candidate, archived or not. A candidate
 * outside the caller's scope only sets the flag; it is not listed.
 */
export class CandidateDuplicatesResponse {
  @ApiProperty()
  phoneTaken: boolean;

  @ApiProperty()
  emailTaken: boolean;

  /** At most two: one per field. */
  @ApiProperty({ type: [CandidateMatch] })
  matches: CandidateMatch[];
}
