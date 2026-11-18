import {
  APPROVAL_STAGES,
  STAGE_REQUEST_NOTE_MAX,
  SUBMISSION_STATUSES,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /stage-change-requests`: the submission, the stage to move it to and an optional reason. */
export class CreateStageRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from your pipeline.' })
  submissionId: string;

  @ApiProperty({ enum: APPROVAL_STAGES })
  @IsIn(APPROVAL_STAGES, {
    message: 'Only a move to Selected, Joined or Dropped needs approval.',
  })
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
}
