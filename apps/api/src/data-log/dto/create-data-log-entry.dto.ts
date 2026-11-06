import {
  DATA_LOG_REMARK_MAX,
  DATA_LOG_STATUSES,
  LEAD_SOURCES,
  type DataLogStatus,
  type LeadSource,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PHONE_MESSAGE, PHONE_PATTERN } from '@fa/shared';

import { toPhone } from '../../candidates/phone.js';
import { OptionalDay } from '../../common/optional-day.js';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * A new row in the caller's data log (T-795, D-129). Name, phone and source are required. The
 * owner is the caller (never sent). The phone must not already be in the caller's own data log,
 * archived rows included (409); another Team Lead may log the same person.
 */
export class CreateDataLogEntryDto {
  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the full name.' })
  @MaxLength(120)
  name: string;

  /** An Indian mobile number; stored as its 10 digits (D-025). */
  @ApiProperty({ example: '+91 98765 43210' })
  @Transform(toPhone)
  @IsString()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone: string;

  @ApiProperty({ enum: LEAD_SOURCES })
  @IsIn(LEAD_SOURCES, { message: 'Choose where the person came from.' })
  source: LeadSource;

  /** Left out = `NEW`. */
  @ApiPropertyOptional({ enum: DATA_LOG_STATUSES })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsIn(DATA_LOG_STATUSES, { message: 'Choose a valid status.' })
  status?: DataLogStatus;

  /** When to follow up next, `YYYY-MM-DD`. */
  @OptionalDay('next follow-up date', '2026-11-10')
  nextFollowUpOn?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: DATA_LOG_REMARK_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(DATA_LOG_REMARK_MAX)
  remark?: string | null;
}
