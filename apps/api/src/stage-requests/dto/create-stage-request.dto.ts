import {
  STAGES,
  STAGE_REQUEST_NOTE_MAX,
  SUBMISSION_STATUSES,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /stage-change-requests`: the submission, the stage to move it to and an optional reason. */
export class CreateStageRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from your pipeline.' })
  submissionId: string;

  /** Any stage: which moves need approval is `approvalFor`'s to say; one the caller may make is a 400 (T-2526, D-22523). */
  @ApiProperty({ enum: STAGES })
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage: Stage;

  /**
   * The status within `stage` to land on when approved (T-2128, D-2370): Rejected or Not interested with Dropped.
   * Checked by `assertStatusFits`; left out or null = none.
   */
  @ApiPropertyOptional({ enum: SUBMISSION_STATUSES, nullable: true })
  @IsOptional()
  @IsIn(SUBMISSION_STATUSES, { message: 'Choose a valid status.' })
  status?: SubmissionStatus | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: STAGE_REQUEST_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(STAGE_REQUEST_NOTE_MAX, {
    message: `Keep the reason to ${STAGE_REQUEST_NOTE_MAX} characters.`,
  })
  note?: string | null;

  /** Why it should be dropped, from `GET /rejection-reasons`. Only with stage DROPPED (T-882, F-149). */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid rejection reason.' })
  rejectionReasonId?: string | null;

  /**
   * The day the person left or did not join, `YYYY-MM-DD`, not after today (T-2513, D-22513). Only with stage DROPPED;
   * left out = today. The approval records this day, whenever it happens.
   */
  @ApiPropertyOptional({ example: '2026-11-20' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the drop date as YYYY-MM-DD.',
  })
  @IsDateString({ strict: true }, { message: 'Enter a real drop date.' })
  droppedOn?: string;
}
