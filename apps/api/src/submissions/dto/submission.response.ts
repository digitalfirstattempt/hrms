import { STAGES, type Page, type Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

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

/** A candidate put forward for one requirement, at one pipeline stage. */
export class SubmissionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** Why it was dropped; null when not dropped or no reason was given (T-882). */
  @ApiProperty({ type: SubmissionRejectionReason, nullable: true })
  rejectionReason: SubmissionRejectionReason | null;

  /** When it reached its current stage (the latest stage-log row). */
  @ApiProperty({ type: String, format: 'date-time' })
  stageSince: string;

  @ApiProperty({ type: SubmissionCandidateSummary })
  candidate: SubmissionCandidateSummary;

  @ApiProperty({ type: SubmissionRequirementSummary })
  requirement: SubmissionRequirementSummary;

  /** Who works it: the person who put the candidate forward. */
  @ApiProperty({ type: SubmissionPerson })
  owner: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The request waiting for approval, or null (T-800, D-133). */
  @ApiProperty({ type: SubmissionPendingRequest, nullable: true })
  pendingRequest: SubmissionPendingRequest | null;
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

/** An earlier dropped submission of the same candidate on the same job, with its reason and log (T-1754, FLOW-023). */
export class EarlierAttemptResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: SubmissionPerson })
  owner: SubmissionPerson;

  @ApiProperty({ type: SubmissionRejectionReason, nullable: true })
  rejectionReason: SubmissionRejectionReason | null;

  /** When it was dropped (the stage-log row that moved it to Dropped); null on old rows with none. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  droppedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Its stage log, oldest first, with the remarks as they stand now (at most 100 rows). */
  @ApiProperty({ type: [StageChangeResponse] })
  changes: StageChangeResponse[];
}

export class EarlierAttemptPage implements Page<EarlierAttemptResponse> {
  @ApiProperty({ type: [EarlierAttemptResponse] })
  items: EarlierAttemptResponse[];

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
