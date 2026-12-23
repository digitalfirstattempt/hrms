import {
  POST_INTERVIEW_STATUSES,
  STAGE_REQUEST_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  type Page,
  type PostInterviewStatus,
  type Stage,
  type StageRequestStatus,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import {
  SubmissionCandidateSummary,
  SubmissionPerson,
  SubmissionRejectionReason,
  SubmissionRequirementSummary,
} from '../../submissions/dto/submission.response.js';

/** The submission a request is about. */
export class StageRequestSubmission {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The stage the candidate is at now (it may have moved since the request was made). */
  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty({ type: SubmissionCandidateSummary })
  candidate: SubmissionCandidateSummary;

  @ApiProperty({ type: SubmissionRequirementSummary })
  requirement: SubmissionRequirementSummary;
}

/** A stage-change request in the list, and the body of every request route. */
export class StageRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The reason asked for a move to Dropped, or null (T-882). */
  @ApiProperty({ type: SubmissionRejectionReason, nullable: true })
  rejectionReason: SubmissionRejectionReason | null;

  @ApiProperty({ type: StageRequestSubmission })
  submission: StageRequestSubmission;

  /** The stage the candidate was at when the request was made. */
  @ApiProperty({ enum: STAGES })
  fromStage: Stage;

  @ApiProperty({ enum: STAGES })
  toStage: Stage;

  /** The status within `toStage` asked for, or null (T-2128, D-2370). */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  toStatus: SubmissionStatus | null;

  /** The post-interview outcome an interview result asked for, set on approval (T-2479, D-22479), or null. */
  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  /**
   * The day the person left or did not join, which the approval records (T-2513, D-22513): the day given, else the India
   * day of the request. Null unless `toStage` is DROPPED.
   */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  droppedOn: string | null;

  @ApiProperty({ enum: STAGE_REQUEST_STATUSES })
  status: StageRequestStatus;

  @ApiProperty({ type: PersonSummary })
  requestedBy: PersonSummary;

  /**
   * Who is asked to decide it: the client's onboarding owner for Joined (T-2363, D-22363) and for a drop of a candidate
   * who has a joining date but has not joined (T-2513, D-22513; the client's Manager may decide that one too), else the
   * client's Manager (T-2516, D-22516). Null when that person asked or is archived: the Owner decides.
   */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  approver: SubmissionPerson | null;

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt: string;

  /** The requester's reason, when given. */
  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** Who approved, rejected or cancelled it; null while pending. */
  @ApiProperty({ type: PersonSummary, nullable: true })
  decidedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  /** The reason given for rejecting, or the note on an approval or cancel. */
  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  /** The caller may approve or reject it now. */
  @ApiProperty()
  canDecide: boolean;

  /** The caller may cancel it now: their own, while pending. */
  @ApiProperty()
  canCancel: boolean;
}

export class StageRequestPage implements Page<StageRequestResponse> {
  @ApiProperty({ type: [StageRequestResponse] })
  items: StageRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
