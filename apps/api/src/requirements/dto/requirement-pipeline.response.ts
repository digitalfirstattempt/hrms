import {
  INTERVIEW_STATUSES,
  STAGES,
  type InterviewStatus,
  type Page,
  type Stage,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  SubmissionCandidateSummary,
  SubmissionPerson,
} from '../../submissions/dto/submission.response.js';

/** How many candidates the requirement has at one stage, whatever the page shows. */
export class RequirementStageCount {
  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty()
  total: number;
}

/** One interview round of the candidate for this requirement. */
export class PipelineInterview {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  round: number;

  /** When it is. With `timeSet` false only the day is known and this is the start of that India day (T-2157, T-2241). */
  @ApiProperty({ type: String, format: 'date-time' })
  scheduledAt: string;

  @ApiProperty()
  timeSet: boolean;

  @ApiProperty({ enum: INTERVIEW_STATUSES })
  status: InterviewStatus;

  /** Times the round was moved; a Scheduled round moved at least once reads Rescheduled (T-2508). */
  @ApiProperty({ type: 'integer' })
  rescheduleCount: number;

  /** Scheduled, past and still waiting for a result (T-2332), as on the Interviews page (T-2508). */
  @ApiProperty()
  pending: boolean;

  /** Scheduled, the time has passed and no result is recorded, but the candidate joined or was dropped, so none is waited for (T-2508). */
  @ApiProperty()
  notRecorded: boolean;
}

/** The joining date set for a selected candidate. */
export class PipelineJoining {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date' })
  joiningDate: string;
}

/** The invoice in force that bills the candidate. */
export class PipelineBilling {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory number, `FA/26-27/0001`. */
  @ApiProperty()
  number: string;

  @ApiProperty()
  feePaise: number;
}

/** One candidate in the requirement's pipeline: their submission, interviews, selection, joining and billing. */
export class PipelineCandidate {
  /** The submission id (the pipeline board opens it). */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** When it reached its current stage (the latest stage-log row). */
  @ApiProperty({ type: String, format: 'date-time' })
  stageSince: string;

  /** When the candidate was last moved to Selected; null if never. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  selectedAt: string | null;

  @ApiProperty({ type: SubmissionCandidateSummary })
  candidate: SubmissionCandidateSummary;

  /** Who works it: the person who put the candidate forward. */
  @ApiProperty({ type: SubmissionPerson })
  owner: SubmissionPerson;

  /** The rounds, oldest first. */
  @ApiProperty({ type: [PipelineInterview] })
  interviews: PipelineInterview[];

  @ApiProperty({ type: PipelineJoining, nullable: true })
  joining: PipelineJoining | null;

  /** Only for `REQUIREMENT_BILLING_ROLES` (Owner, Manager); the key is absent for any other role. Null when not invoiced. */
  @ApiPropertyOptional({ type: PipelineBilling, nullable: true })
  billing?: PipelineBilling | null;
}

/** A page of the requirement's candidates, stage by stage, with the count of every stage. */
export class RequirementPipelinePage implements Page<PipelineCandidate> {
  @ApiProperty({ type: [PipelineCandidate] })
  items: PipelineCandidate[];

  /** Candidates matching the `stage` filter, if any. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** One entry per stage in `STAGES` order, ignoring the `stage` filter. */
  @ApiProperty({ type: [RequirementStageCount] })
  stages: RequirementStageCount[];
}
