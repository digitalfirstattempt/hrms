import type { Page, PrescreenQuestionType } from '@fa/shared';
import { PRESCREEN_QUESTION_TYPES } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * A pre-screening question. The answer key (`knockout`, `expectedYes`, `minNumber`, `score`) is
 * left out for a Recruiter (`canSeePrescreenCriteria`): the key is absent, not null.
 */
export class PrescreenQuestionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  text: string;

  @ApiProperty({ enum: PRESCREEN_QUESTION_TYPES })
  type: PrescreenQuestionType;

  @ApiProperty()
  mandatory: boolean;

  @ApiPropertyOptional()
  knockout?: boolean;

  @ApiPropertyOptional({ nullable: true, type: Boolean })
  expectedYes?: boolean | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  minNumber?: number | null;

  @ApiPropertyOptional()
  score?: number;
}

export class PrescreenQuestionPage implements Page<PrescreenQuestionResponse> {
  @ApiProperty({ type: [PrescreenQuestionResponse] })
  items: PrescreenQuestionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * One answer on a submission, with the question as it was asked. `met`, `maxScore` and
 * `scoreAwarded` show the answer key, so they are absent for a Recruiter (`canSeePrescreenCriteria`).
 */
export class PrescreenAnswerResponse {
  @ApiProperty({ format: 'uuid' })
  questionId: string;

  @ApiProperty()
  question: string;

  /** Empty when the question was left unanswered. */
  @ApiProperty()
  answer: string;

  /** Null when the question had no criterion. */
  @ApiPropertyOptional({ nullable: true, type: Boolean })
  met?: boolean | null;

  @ApiPropertyOptional()
  maxScore?: number;

  @ApiPropertyOptional()
  scoreAwarded?: number;
}

/** A submission's pre-screening: every answer, and (not for a Recruiter) the points earned of the points on offer. */
export class SubmissionPrescreenResponse {
  @ApiProperty({ type: [PrescreenAnswerResponse] })
  answers: PrescreenAnswerResponse[];

  @ApiPropertyOptional()
  score?: number;

  @ApiPropertyOptional()
  maxScore?: number;
}
