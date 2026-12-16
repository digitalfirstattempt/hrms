import {
  APPLICATION_CALL_STATUSES,
  JOB_APPLICATION_CALL_NOTE_MAX,
  type ApplicationCallStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `PUT /submissions/:id/call-status` (T-2474, D-22474): one call logged on a partner application, with the same four
 * outcomes and note limit as a job application's call (D-22472).
 */
export class SetPartnerCallStatusDto {
  @ApiProperty({ enum: APPLICATION_CALL_STATUSES })
  @IsIn(APPLICATION_CALL_STATUSES, { message: 'Choose a call status.' })
  status: ApplicationCallStatus;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_CALL_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_CALL_NOTE_MAX, {
    message: `Keep the note under ${JOB_APPLICATION_CALL_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
