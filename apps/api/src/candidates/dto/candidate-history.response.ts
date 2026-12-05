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

/** What a history row records: a stage move of a submission, or a change of the candidate's owner (T-2446c). */
export const CANDIDATE_HISTORY_TYPES = ['STAGE', 'REASSIGN'] as const;
export type CandidateHistoryType = (typeof CANDIDATE_HISTORY_TYPES)[number];

/**
 * One row of the candidate's history: a stage move of one of their submissions (T-809, F-028) or a reassign
 * (T-2446c, from `candidate_owner_changes`). The submission, job and stage fields are null on a REASSIGN row, the
 * owner fields null on a STAGE row.
 */
export class CandidateHistoryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CANDIDATE_HISTORY_TYPES })
  type: CandidateHistoryType;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  submissionId: string | null;

  @ApiProperty({ type: HistoryRequirement, nullable: true })
  requirement: HistoryRequirement | null;

  /** Null on the first row, when the candidate was put forward, and on a REASSIGN row. */
  @ApiProperty({ enum: STAGES, nullable: true })
  fromStage: Stage | null;

  @ApiProperty({ enum: STAGES, nullable: true })
  toStage: Stage | null;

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

  /** The owner before a reassign; null on a STAGE row. */
  @ApiProperty({ type: PersonSummary, nullable: true })
  fromOwner: PersonSummary | null;

  /** The owner after a reassign; null on a STAGE row. */
  @ApiProperty({ type: PersonSummary, nullable: true })
  toOwner: PersonSummary | null;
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
