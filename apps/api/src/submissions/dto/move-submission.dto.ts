import {
  INTERVIEW_MODES,
  INTERVIEW_TIME_PATTERN,
  STAGES,
  SUBMISSION_STATUSES,
  type InterviewMode,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { INTERVIEW_TIME_MESSAGE } from '../../interviews/dto/create-interview.dto.js';

/**
 * `POST /submissions/:id/move`: the new stage, and an optional note for the stage log. `status` is the status within
 * that stage (T-1904, D-2280); naming the current stage with another status changes only the status.
 */
export class MoveSubmissionDto {
  @ApiProperty({ enum: STAGES })
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage: Stage;

  /** One of the stage's own statuses (`SUBMISSION_STATUS_STAGE`); left out or null = none. */
  @ApiPropertyOptional({ enum: SUBMISSION_STATUSES, nullable: true })
  @IsOptional()
  @IsIn(SUBMISSION_STATUSES, { message: 'Choose a valid status.' })
  status?: SubmissionStatus | null;

  /**
   * The agency's custom stage inside `stage` to land in (T-2456, D-22456); null = the stage's base column. Left out =
   * the base column on a move to another stage, and the current column on a change within the same stage (a
   * status-only change keeps the card where it is). Naming the current stage with another custom stage moves only
   * between its columns.
   */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid custom stage.' })
  customStageId?: string | null;

  /**
   * When the interview is: ISO 8601 with an offset, or only the day `YYYY-MM-DD` when the time is not known yet (T-2157,
   * FLOW-031). Required with status Proceed for interview, refused otherwise: the move books the next round in the same
   * transaction (T-2058, D-2281).
   */
  @ApiPropertyOptional({
    type: String,
    description: 'A day `YYYY-MM-DD`, or a date-time with an offset.',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: INTERVIEW_TIME_MESSAGE })
  @Matches(INTERVIEW_TIME_PATTERN, { message: INTERVIEW_TIME_MESSAGE })
  interviewAt?: string;

  /** In person, video or phone for the round the move books (T-2157, FLOW-031). Only with `interviewAt`. */
  @ApiPropertyOptional({ enum: INTERVIEW_MODES, nullable: true })
  @IsOptional()
  @IsIn(INTERVIEW_MODES, { message: 'Choose in person, video or phone.' })
  interviewMode?: InterviewMode | null;

  /** Room or video-call link of the round the move books (T-2128, D-2372). Only with `interviewAt`. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the place or link to 500 characters.' })
  interviewLocation?: string | null;

  /** Who interviews in the round the move books (T-2128, D-2372). Only with `interviewAt`. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Keep the interviewer name to 200 characters.' })
  interviewerName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the note to 500 characters.' })
  note?: string | null;

  /** Why it is dropped, from `GET /rejection-reasons`. Only with stage DROPPED (T-882, F-149). */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid rejection reason.' })
  rejectionReasonId?: string | null;

  /** The day the person dropped, `YYYY-MM-DD`, not after today (T-2061, D-2190). Only with stage DROPPED; left out = today. */
  @ApiPropertyOptional({ example: '2026-11-20' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the drop date as YYYY-MM-DD.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a real drop date.' })
  droppedOn?: string;
}
