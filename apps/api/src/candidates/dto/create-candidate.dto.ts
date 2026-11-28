import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { trim, trimOrNull } from '../../common/text.js';
import {
  CANDIDATE_CV_SHARED_WITH_MAX,
  CANDIDATE_GENDERS,
  CANDIDATE_SECTOR_MAX,
  CANDIDATE_SKILLS_MAX,
  CANDIDATE_SOURCES,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  type CandidateGender,
  type CandidateSource,
  type CustomFieldValue,
} from '@fa/shared';
import { OptionalDay } from '../../common/optional-day.js';

import { toPhone } from '../phone.js';

/** Largest value of a Prisma `Int` column (₹2.14 crore in paise). */
const INT_MAX = 2_147_483_647;

/** 50 years, to catch typos. */
export const MAX_EXPERIENCE_MONTHS = 600;

/** One year, to catch typos. */
export const MAX_NOTICE_PERIOD_DAYS = 365;

/** Optional email: stored lower-case (D-009); empty clears it. */
export const toEmailOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const email = normalizeEmail(value);
  return email === '' ? null : email;
};

/**
 * A new candidate. Name and phone are required; the rest of the profile can be filled in
 * later. The owner is the caller (never sent). Phone and email must not belong to another
 * candidate, archived or not (409).
 */
export class CreateCandidateDto {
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

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  currentCompany?: string | null;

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

  /** Annual CTC in paise (₹1 = 100). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the current CTC in whole paise.' })
  @Min(0, { message: 'The current CTC cannot be negative.' })
  @Max(INT_MAX, { message: 'The current CTC is too large.' })
  currentCtcPaise?: number | null;

  /** Annual CTC in paise (₹1 = 100). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the expected CTC in whole paise.' })
  @Min(0, { message: 'The expected CTC cannot be negative.' })
  @Max(INT_MAX, { message: 'The expected CTC is too large.' })
  expectedCtcPaise?: number | null;

  /** 0 = can join at once. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_NOTICE_PERIOD_DAYS,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the notice period in whole days.' })
  @Min(0, { message: 'The notice period cannot be negative.' })
  @Max(MAX_NOTICE_PERIOD_DAYS, {
    message: `The notice period can be at most ${MAX_NOTICE_PERIOD_DAYS} days.`,
  })
  noticePeriodDays?: number | null;

  /** A city or area, free text. */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  currentLocation?: string | null;

  /** Free text, e.g. "B.Com". */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'B.Com' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  education?: string | null;

  /** Comma-separated skills, free text (T-1713, FLOW-027). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Tally, GST filing, Excel',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_SKILLS_MAX)
  skills?: string | null;

  @ApiPropertyOptional({ type: Boolean, nullable: true })
  @IsOptional()
  @IsBoolean({ message: 'Two-wheeler must be yes or no.' })
  ownsTwoWheeler?: boolean | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  /** `YYYY-MM-DD`, not in the future (the service checks). Age is worked out from it (T-1647). */
  @OptionalDay('date of birth', '1995-03-10')
  dateOfBirth?: string | null;

  @ApiPropertyOptional({
    enum: CANDIDATE_GENDERS,
    nullable: true,
    example: 'FEMALE',
  })
  @IsOptional()
  @IsIn(CANDIDATE_GENDERS, { message: 'Choose male, female or other.' })
  gender?: CandidateGender | null;

  /** Where the candidate came from (T-2056); empty = not recorded. A vendor's candidate is always `VENDOR`. */
  @ApiPropertyOptional({
    enum: CANDIDATE_SOURCES,
    nullable: true,
    example: 'REFERRAL',
  })
  @IsOptional()
  @IsIn(CANDIDATE_SOURCES, {
    message:
      'Choose job portal, referral, vendor, walk-in, website or other as the source.',
  })
  source?: CandidateSource | null;

  /** Industry or sector, free text (T-1647). */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Retail' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_SECTOR_MAX)
  sector?: string | null;

  /** Who the CV was shared with (a manager or a group); empty = not shared (T-1647). */
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CANDIDATE_CV_SHARED_WITH_MAX)
  cvSharedWith?: string | null;

  /**
   * Values of the agency's custom fields (T-845, F-112), field id to value: text, a number, a `YYYY-MM-DD` date, a
   * boolean or one of the field's options, by the field's type. On an edit only the fields sent change; `null` (or empty
   * text) clears one. An id that is not a live field, or a value of the wrong type, is a 400 naming `customFields.<id>`.
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
      nullable: true,
    },
  })
  @IsOptional()
  @IsObject({ message: 'Custom fields must be an object.' })
  customFields?: Record<string, CustomFieldValue | null>;
}
