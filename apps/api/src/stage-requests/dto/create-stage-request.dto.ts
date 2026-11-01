import {
  APPROVAL_STAGES,
  STAGE_REQUEST_NOTE_MAX,
  type Stage,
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
}
