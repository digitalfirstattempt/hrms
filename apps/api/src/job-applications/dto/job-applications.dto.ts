import {
  JOB_APPLICATION_NAME_MAX,
  JOB_APPLICATION_NOTE_MAX,
  JOB_APPLICATION_SKILLS_MAX,
  JOB_APPLICATION_SOURCE_MAX,
  PHONE_MESSAGE,
  PHONE_PATTERN,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsISO8601,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { toPhone } from '../../candidates/phone.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';

/** The form on the public job page (T-1645, D-1190). */
export class ApplyDto {
  @ApiProperty({ maxLength: JOB_APPLICATION_NAME_MAX, example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter your name.' })
  @MaxLength(JOB_APPLICATION_NAME_MAX)
  name: string;

  @ApiProperty({ example: '9876543210' })
  @Transform(toPhone)
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === ''
      ? null
      : typeof value === 'string'
        ? normalizeEmail(value)
        : value,
  )
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_SKILLS_MAX,
    description: 'Skills in the applicant’s own words.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_SKILLS_MAX)
  skills?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_NOTE_MAX)
  note?: string | null;

  @ApiPropertyOptional({
    maxLength: JOB_APPLICATION_SOURCE_MAX,
    description:
      'The `source` or `utm_source` of the link. Cleaned by the API.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The `utm_medium` of the link.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  utmMedium?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The `utm_campaign` of the link.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  utmCampaign?: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListJobApplicationsQuery extends PaginationQuery {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description: 'Sent on or after this India day (YYYY-MM-DD).',
  })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  createdFrom?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description: 'Sent on or before this India day (YYYY-MM-DD).',
  })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  createdTo?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only this requirement.',
  })
  @IsOptional()
  @IsUUID()
  requirementId?: string;

  @ApiPropertyOptional({
    description:
      'Only this source (website, whatsapp, facebook, instagram, shared-link, or another tag).',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_SOURCE_MAX)
  source?: string;

  @ApiPropertyOptional({
    description: 'Skill search: every word must appear in the skills or note.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  skill?: string;

  @ApiPropertyOptional({
    description: 'Only applications nobody has opened yet.',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  unviewed?: boolean;
}
