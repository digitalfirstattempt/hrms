import { LEAD_SOURCES, type LeadSource } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_EXPERIENCE_MONTHS,
  toEmailOrNull,
} from '../../candidates/dto/create-candidate.dto.js';
import { PHONE_MESSAGE, PHONE_PATTERN } from '@fa/shared';

import { toPhone } from '../../candidates/phone.js';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * A new lead (T-306, D-031). Name, phone and source are required; the rest can be filled in
 * while screening. The owner is the caller (never sent). The phone must not belong to another
 * lead (409); it may belong to a candidate, which converting then refuses.
 */
export class CreateLeadDto {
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

  /** Stored lower-case (D-009). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'deepa@example.test',
  })
  @Transform(toEmailOrNull)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string | null;

  @ApiProperty({ enum: LEAD_SOURCES })
  @IsIn(LEAD_SOURCES, { message: 'Choose where the lead came from.' })
  source: LeadSource;

  /** What the person does, e.g. "Field sales, BFSI". */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  skills?: string | null;

  /** Total experience in whole months. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_EXPERIENCE_MONTHS,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the experience in whole months.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(MAX_EXPERIENCE_MONTHS, {
    message: `Experience can be at most ${MAX_EXPERIENCE_MONTHS} months.`,
  })
  experienceMonths?: number | null;

  /** A city or area, free text. */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}
