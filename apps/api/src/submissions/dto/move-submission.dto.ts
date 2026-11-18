import {
  STAGES,
  SUBMISSION_STATUSES,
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

/** An ISO date-time must end in `Z` or an offset, so it never depends on the server's time zone. */
const WITH_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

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
   * When the interview is, ISO 8601 with an offset. Required with status Proceed for interview, refused otherwise: the
   * move books the next round in the same transaction (T-2058, D-2281).
   */
  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'Enter when the interview is as a date and time.' },
  )
  @Matches(WITH_OFFSET, {
    message: 'Give the interview time with a time zone offset.',
  })
  interviewAt?: string;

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
