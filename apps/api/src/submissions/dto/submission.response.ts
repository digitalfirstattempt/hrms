import {
  APPLICATION_CALL_STATUSES,
  type ApplicationCallStatus,
  CLIENT_CUSTOM_FIELD_TYPES,
  type ClientCustomFieldType,
  POST_INTERVIEW_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  type Page,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
  type CustomFieldValue,
  CLIENT_FORM_DETAILS,
  type ClientFormDetail,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ClientCustomFieldResponse } from '../../clients/dto/client-custom-fields.dto.js';
import { CustomStageRef } from '../../pipeline-config/dto/custom-stage.response.js';

/** The candidate put forward. `code` is shown as CAND-0001. */
export class SubmissionCandidateSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;
}

/** The vendor a candidate came from (T-2359). `code` is shown as VEN-0001. */
export class SubmissionVendorSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The candidate on a pipeline row, with the vendor who sent them: null for a staff-sourced candidate (T-2359). */
export class SubmissionCandidate extends SubmissionCandidateSummary {
  @ApiProperty({ type: SubmissionVendorSummary, nullable: true })
  vendor: SubmissionVendorSummary | null;
}

/** The client of the requirement. */
export class SubmissionClientSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The job opening. `code` is shown as REQ-0001. */
export class SubmissionRequirementSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: SubmissionClientSummary })
  client: SubmissionClientSummary;
}

/** A staff member named on a submission: its owner, or who moved it. */
export class SubmissionPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The stage-change request waiting for an approver on a submission (T-800, D-133). */
export class SubmissionPendingRequest {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  toStage: Stage;

  /** The status within `toStage` asked for, or null (T-2142). */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  toStatus: SubmissionStatus | null;

  @ApiProperty({ type: SubmissionPerson })
  requestedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Why a submission was dropped, from the rejection catalog (T-882). */
export class SubmissionRejectionReason {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;
}

/** One answer to a client's own submission field, with the label and type as they were when it was given (T-2457). */
export class SubmissionClientFieldAnswer {
  @ApiProperty({ format: 'uuid' })
  fieldId: string;

  @ApiProperty()
  label: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_TYPES,
    enumName: 'ClientCustomFieldType',
  })
  type: ClientCustomFieldType;

  /** Text as given: a number as digits, a date as `YYYY-MM-DD`, a choice as the option. */
  @ApiProperty()
  value: string;
}

/** The partner candidate's profile, for the Partner applications list (T-2481, Book1 Partner application sheet). */
export class PartnerCandidateDetails {
  /** 10 digits (D-025): the Number column of the partner sheet (T-2502). Only on rows of `partnerSubmissionScope`. */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  qualification: string | null;

  /** The candidate's industry (`candidates.sector`). */
  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  /** Whole months of experience. */
  @ApiProperty({ type: Number, nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  /** Current CTC per year in paise. */
  @ApiProperty({ type: Number, nullable: true })
  currentCtcPaise: number | null;

  /** The candidate's custom values (T-2511), field id to value, without fields hidden from the caller's role. */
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
}

/** A candidate put forward for one requirement, at one pipeline stage. */
export class SubmissionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The status within the stage, or null (T-1904, D-2280); always one of the stage's own statuses. */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  status: SubmissionStatus | null;

  /** Where the candidate stands after an attended round (T-2469, D-22469); null until a round is attended. Never moves the stage. */
  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  /** The reason given with the latest post-interview change (T-2469, Book1 "Reason of status"); null without one. */
  @ApiProperty({ type: String, nullable: true })
  postInterviewNote: string | null;

  /** The agency's own column inside the stage, or null for the base column (T-2456, D-22456). */
  @ApiProperty({ type: CustomStageRef, nullable: true })
  customStage: CustomStageRef | null;

  /** Why it was dropped; null when not dropped or no reason was given (T-882). */
  @ApiProperty({ type: SubmissionRejectionReason, nullable: true })
  rejectionReason: SubmissionRejectionReason | null;

  /** When it reached its current stage (the latest stage-log row). */
  @ApiProperty({ type: String, format: 'date-time' })
  stageSince: string;

  @ApiProperty({ type: SubmissionCandidate })
  candidate: SubmissionCandidate;

  @ApiProperty({ type: SubmissionRequirementSummary })
  requirement: SubmissionRequirementSummary;

  /** Who works it: the person who put the candidate forward. */
  @ApiProperty({ type: SubmissionPerson })
  owner: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** It has an interview round that is not cancelled (T-2509): without one a move to Interview scheduled must book it. */
  @ApiProperty()
  hasInterviewRound: boolean;

  /** The request waiting for approval, or null (T-800, D-133). */
  @ApiProperty({ type: SubmissionPendingRequest, nullable: true })
  pendingRequest: SubmissionPendingRequest | null;

  /** Who confirms Joined at the client: its effective onboarding owner (T-2363, D-22363). */
  @ApiProperty({ type: SubmissionPerson })
  joiningConfirmer: SubmissionPerson;

  /** The caller moves to Joined directly (the Owner or the onboarding owner); anyone else sends a request. */
  @ApiProperty()
  confirmsJoined: boolean;

  /**
   * Who is asked for Selected and Dropped: the client's Manager (T-2516, D-22516); null = the Owner. A drop that records
   * Not joined also goes to `joiningConfirmer` (D-22513).
   */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  stageApprover: SubmissionPerson | null;

  /** The caller moves to Selected and Dropped directly (the Owner or the client's Manager); anyone else sends a request. */
  @ApiProperty()
  decidesStage: boolean;

  /** The caller may move and edit it (`submissionWriteScope`, T-2513): true on a vendor's row for its recruiter and the people on its job (T-2518); false on a row they may only read (D-22494). */
  @ApiProperty()
  canMove: boolean;

  /** The joining date when one is set, else null (T-2513): a drop before Joined is then Not joined (D-22240). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;

  /** The candidate joined on this job before (a move to Joined is in the log): Dropped back to Joined then asks who decides the joining (T-2541, D-22541). */
  @ApiProperty()
  hasJoined: boolean;

  /** Answers to the client's own fields given when it was put forward, in form order; empty when none (T-2457). */
  @ApiProperty({ type: [SubmissionClientFieldAnswer] })
  clientFieldAnswers: SubmissionClientFieldAnswer[];

  /**
   * The client's live form fields in form order (T-2465): what Fill client form asks, and which required ones the
   * stored answers lack. Empty when the client asks nothing.
   */
  @ApiProperty({ type: [ClientCustomFieldResponse] })
  clientFields: ClientCustomFieldResponse[];

  /** The candidate's own details the client form still needs (T-2540, D-22533); empty when all are given. */
  @ApiProperty({ enum: CLIENT_FORM_DETAILS, isArray: true })
  missingCandidateDetails: ClientFormDetail[];

  /** Latest call status of a partner application (T-2474, D-22474); null until someone logs a call. */
  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  callStatus: ApplicationCallStatus | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  callStatusAt: string | null;

  @ApiProperty({ type: SubmissionPerson, nullable: true })
  callStatusBy: SubmissionPerson | null;

  /** Who picked the partner application: whoever logged its first call (T-2474); null while nobody has. */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  pickedBy: SubmissionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pickedAt: string | null;

  /**
   * The caller may log a call on it (T-2474, D-22475 line 4): a partner application whose owner or requirement assignee
   * the caller is, or any in-scope one for the Owner or a Manager. Always false on a staff submission.
   */
  @ApiProperty()
  canLogCall: boolean;

  /**
   * The candidate's profile (T-2481): set only on a list read with `origin=VENDOR` (Partner applications), one bounded
   * read per page; absent on every other submission response.
   */
  @ApiPropertyOptional({ type: PartnerCandidateDetails, nullable: true })
  partnerCandidate?: PartnerCandidateDetails | null;
}

/** One call logged on a partner application (T-2474, D-22474): who, when, from, to and the note. */
export class SubmissionCallChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  fromStatus: ApplicationCallStatus | null;

  @ApiProperty({ enum: APPLICATION_CALL_STATUSES })
  toStatus: ApplicationCallStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: SubmissionPerson })
  changedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class SubmissionCallChangePage implements Page<SubmissionCallChangeResponse> {
  @ApiProperty({ type: [SubmissionCallChangeResponse] })
  items: SubmissionCallChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class SubmissionPage implements Page<SubmissionResponse> {
  @ApiProperty({ type: [SubmissionResponse] })
  items: SubmissionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One stage-log row: who moved the submission from which stage to which, and when. */
export class StageChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first row, when the candidate was put forward. */
  @ApiProperty({ enum: STAGES, nullable: true })
  fromStage: Stage | null;

  @ApiProperty({ enum: STAGES })
  toStage: Stage;

  /** The status within the stage before and after the change (T-1904); null when there was none. */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  fromStatus: SubmissionStatus | null;

  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  toStatus: SubmissionStatus | null;

  /** The custom stage before and after the change (T-2456, D-22456); null = the base column. */
  @ApiProperty({ type: CustomStageRef, nullable: true })
  fromCustomStage: CustomStageRef | null;

  @ApiProperty({ type: CustomStageRef, nullable: true })
  toCustomStage: CustomStageRef | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** How many times the remark was edited after it was written (T-1640). */
  @ApiProperty()
  editCount: number;

  @ApiProperty({ type: SubmissionPerson })
  changedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** One stage-log row of an earlier, dropped attempt on the same job (T-1754, FLOW-023). */
export class EarlierAttemptChangeResponse extends StageChangeResponse {
  /** The earlier submission this row belongs to. */
  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  /** Recruiter who owned that earlier submission. */
  @ApiProperty({ type: SubmissionPerson })
  attemptOwner: SubmissionPerson;

  /** The reason that earlier submission was dropped for, when one was chosen. */
  @ApiProperty({ type: String, nullable: true })
  attemptRejectionReason: string | null;
}

export class EarlierAttemptPage implements Page<EarlierAttemptChangeResponse> {
  @ApiProperty({ type: [EarlierAttemptChangeResponse] })
  items: EarlierAttemptChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One edit of a stage-log remark: the text before and after, who changed it, when and why (T-1640). */
export class StageRemarkEditResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true })
  previousNote: string | null;

  @ApiProperty({ type: String, nullable: true })
  newNote: string | null;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: SubmissionPerson })
  editedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class StageRemarkEditPage implements Page<StageRemarkEditResponse> {
  @ApiProperty({ type: [StageRemarkEditResponse] })
  items: StageRemarkEditResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class StageChangePage implements Page<StageChangeResponse> {
  @ApiProperty({ type: [StageChangeResponse] })
  items: StageChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One attempt to email the joining confirmation (T-1728, Excel FLOW-040 "send history and errors logged"). */
export class JoiningEmailResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Addresses mailed, comma separated, as they were then. Empty when the attempt failed before they were known. */
  @ApiProperty()
  toEmails: string;

  @ApiProperty()
  ccEmails: string;

  @ApiProperty()
  subject: string;

  /** SENT = the relay accepted it, not that the recipients got it. */
  @ApiProperty({ enum: ['SENT', 'FAILED'] })
  status: 'SENT' | 'FAILED';

  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class JoiningEmailPage implements Page<JoiningEmailResponse> {
  @ApiProperty({ type: [JoiningEmailResponse] })
  items: JoiningEmailResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
