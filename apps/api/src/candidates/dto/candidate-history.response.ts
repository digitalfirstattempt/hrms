import {
  STAGES,
  SUBMISSION_STATUSES,
  type Page,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

class HistoryClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The job a stage move was for. */
class HistoryRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as REQ-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: HistoryClient })
  client: HistoryClient;
}

/** The stage-change request (T-800) whose approval made this move. */
export class HistoryApprovedRequest {
  @ApiProperty({ type: PersonSummary })
  requestedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt: string;
}

/** One stage move of one of the candidate's submissions (T-809, F-028). */
export class CandidateHistoryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  @ApiProperty({ type: HistoryRequirement })
  requirement: HistoryRequirement;

  /** Null on the first row, when the candidate was put forward. */
  @ApiProperty({ enum: STAGES, nullable: true })
  fromStage: Stage | null;

  @ApiProperty({ enum: STAGES })
  toStage: Stage;

  /** The status within the stage before and after (T-1904, T-2128); a status-only change keeps the stage. */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  fromStatus: SubmissionStatus | null;

  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  toStatus: SubmissionStatus | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set when an approved request made this move; null for a move made directly. */
  @ApiProperty({ type: HistoryApprovedRequest, nullable: true })
  approvedRequest: HistoryApprovedRequest | null;
}

export class CandidateHistoryPage implements Page<CandidateHistoryResponse> {
  @ApiProperty({ type: [CandidateHistoryResponse] })
  items: CandidateHistoryResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
