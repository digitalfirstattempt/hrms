import {
  CONSENT_NOTE_MAX,
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  CONSENT_STATUSES,
  type ConsentPurpose,
  type ConsentSource,
  type ConsentStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

export class CreateConsentDto {
  @ApiProperty({ enum: CONSENT_PURPOSES })
  @IsIn(CONSENT_PURPOSES, { message: 'Choose what the candidate agreed to.' })
  purpose: ConsentPurpose;

  @ApiProperty({ enum: CONSENT_STATUSES })
  @IsIn(CONSENT_STATUSES, { message: 'Choose agreed or withdrawn.' })
  status: ConsentStatus;

  @ApiProperty({ enum: CONSENT_SOURCES })
  @IsIn(CONSENT_SOURCES, { message: 'Choose how the candidate told you.' })
  source: ConsentSource;

  @ApiPropertyOptional({
    type: String,
    maxLength: CONSENT_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(CONSENT_NOTE_MAX, {
    message: `A note can be at most ${CONSENT_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
