import {
  VENDOR_JOB_RESPONSES,
  VENDOR_JOB_RESPONSE_NOTE_MAX,
  type VendorJobResponseKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** A vendor's answer to a job it can see: accept, show interest or decline, with an optional note (T-879, D-258). */
export class RespondToRequirementDto {
  @ApiProperty({ enum: VENDOR_JOB_RESPONSES })
  @IsIn(VENDOR_JOB_RESPONSES, {
    message: 'Choose accept, interested or decline.',
  })
  response: VendorJobResponseKind;

  @ApiPropertyOptional({
    type: String,
    maxLength: VENDOR_JOB_RESPONSE_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(VENDOR_JOB_RESPONSE_NOTE_MAX, {
    message: `The note can be at most ${VENDOR_JOB_RESPONSE_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
