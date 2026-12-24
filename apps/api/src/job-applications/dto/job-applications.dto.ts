import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_FILTERS,
  type ApplicationCallStatus,
  type ApplicationCallStatusFilter,
  CLIENT_CUSTOM_FIELD_ANSWER_MAX,
  CONTACT_CHANNELS,
  JOB_APPLICATION_CALL_NOTE_MAX,
  MAX_PRESCREEN_QUESTIONS,
  type ContactChannel,
  type CustomFieldValue,
  JOB_APPLICATION_COMPANY_MAX,
  JOB_APPLICATION_EXPERIENCE_MAX_YEARS,
  JOB_APPLICATION_INDUSTRY_MAX,
  JOB_APPLICATION_LOCATION_MAX,
  JOB_APPLICATION_NAME_MAX,
  JOB_APPLICATION_QUALIFICATION_MAX,
  JOB_APPLICATION_REMARK_MAX,
  JOB_APPLICATION_NOTE_MAX,
  JOB_APPLICATION_SKILLS_MAX,
  JOB_APPLICATION_SOURCE_MAX,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsISO8601,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { toPhone } from '../../candidates/phone.js';
import {
  CLIENT_FIELD_ANSWERS_MESSAGE,
  isClientFieldAnswerMap,
} from '../../submissions/dto/create-submission.dto.js';
import {
  IsEmailAddress,
  IsIndianPhone,
} from '../../common/contact-validators.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { PrescreenAnswerDto } from '../../prescreening/dto/prescreen-answer.dto.js';
import { trim, trimOrNull } from '../../common/text.js';

/** Largest Postgres `integer`: the CTC column is an `Int`. */
const INT_MAX = 2_147_483_647;

/** A multipart form (with a resume) sends the answers as JSON text; text that is not JSON stays and fails `IsObject`. */
function parseAnswers({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  if (value.trim() === '') return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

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
  @IsIndianPhone()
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
  @IsEmailAddress()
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
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: JOB_APPLICATION_EXPERIENCE_MAX_YEARS,
    description: 'Whole years of experience; 0 for a fresher (T-1738).',
  })
  // A multipart form (with a resume, T-1712) sends every field as text.
  @Transform(({ value }: { value: unknown }) =>
    value === ''
      ? null
      : typeof value === 'string' && /^\d{1,3}$/.test(value)
        ? Number(value)
        : value,
  )
  @IsOptional()
  @IsInt({ message: 'Enter your experience in whole years.' })
  @Min(0, { message: 'Experience cannot be below 0 years.' })
  @Max(JOB_APPLICATION_EXPERIENCE_MAX_YEARS, {
    message: `Experience can be at most ${JOB_APPLICATION_EXPERIENCE_MAX_YEARS} years.`,
  })
  experienceYears?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_LOCATION_MAX,
    description: 'Where the applicant lives now (T-2481).',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_LOCATION_MAX)
  location?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_QUALIFICATION_MAX,
    description: 'Highest qualification, in the applicant’s words (T-2481).',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_QUALIFICATION_MAX)
  qualification?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_INDUSTRY_MAX,
    description: 'Industry the applicant works in (T-2481).',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_INDUSTRY_MAX)
  industry?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_COMPANY_MAX,
    description: 'Current employer (T-2481).',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(JOB_APPLICATION_COMPANY_MAX)
  currentCompany?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: INT_MAX,
    description: 'Current CTC per year in paise (₹1 = 100) (T-2481).',
  })
  // A multipart form (with a resume) sends every field as text.
  @Transform(({ value }: { value: unknown }) =>
    value === ''
      ? null
      : typeof value === 'string' && /^\d{1,10}$/.test(value)
        ? Number(value)
        : value,
  )
  @IsOptional()
  @IsInt({ message: 'Enter the current CTC in whole paise.' })
  @Min(0, { message: 'The current CTC cannot be negative.' })
  @Max(INT_MAX, { message: 'The current CTC is too large.' })
  currentCtcPaise?: number | null;

  /**
   * Answers to the fields the page asks (`PublicJobResponse.customFields`, T-2511), field id to value; blank or left out
   * is no answer. Any other id, or a value that does not fit, is a 400 naming `customFields.<id>`.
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
  @Transform(parseAnswers)
  @IsOptional()
  @IsObject({ message: 'Custom fields must be an object.' })
  customFields?: Record<string, CustomFieldValue | null> | null;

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
    minimum: 0,
    description: 'Only applicants with at least this many years (T-1738).',
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(JOB_APPLICATION_EXPERIENCE_MAX_YEARS)
  experienceMin?: number;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Only applicants with at most this many years (T-1738).',
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(JOB_APPLICATION_EXPERIENCE_MAX_YEARS)
  experienceMax?: number;

  @ApiPropertyOptional({
    description: 'Only applications nobody has opened yet.',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  unviewed?: boolean;

  @ApiPropertyOptional({
    description:
      "Everyone's applications in the agency (T-2517): the ones outside the caller's scope come as limited rows. Text search matches only their name and job, and a source, skill, experience, date or `unviewed` filter leaves them out.",
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  everyone?: boolean;

  @ApiPropertyOptional({
    enum: APPLICATION_CALL_STATUS_FILTERS,
    description:
      'Only applications whose latest call status is this one; `none` keeps the ones nobody has called yet (T-2472).',
  })
  @IsOptional()
  @IsIn(APPLICATION_CALL_STATUS_FILTERS, {
    message: 'Choose a call status to filter by.',
  })
  callStatus?: ApplicationCallStatusFilter;
}

/** One call status change on an application (T-2472, D-22472): the outcome and an optional note. */
export class SetCallStatusDto {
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

/** Staff remark on an application (T-1737, FLOW-021); `null` or empty clears it. */
export class SetRemarkDto {
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: JOB_APPLICATION_REMARK_MAX,
  })
  @Transform(trimOrNull)
  @ValidateIf((_: object, v: unknown) => v !== null)
  @IsString()
  @MaxLength(JOB_APPLICATION_REMARK_MAX)
  remark: string | null;
}

/**
 * Applications by source (T-1738b, FLOW-019): every filter of the list but the source itself, so a chip's number is the
 * total of the list it opens (T-2508). Always the caller's own scope: `everyone` is not taken (T-2517), and a source filter
 * leaves the limited rows out of the list, so the numbers still agree.
 */
export class ApplicationSourceCountsQuery extends OmitType(
  ListJobApplicationsQuery,
  ['source', 'everyone', 'page', 'pageSize'] as const,
) {}

/**
 * `POST /job-applications/:id/convert-and-submit` (T-2095, D-2310): make the candidate and put them forward on the
 * application's job. The staff user confirms the applicant said they are interested and how they spoke; that is
 * logged as an Interested contact, which is what the pipeline gate (D-2241) reads.
 */
export class ConvertAndSubmitDto {
  /** Must be `true`: the caller spoke to the applicant and they are interested in this job. */
  @ApiProperty({ type: Boolean, example: true })
  @Equals(true, {
    message:
      'Confirm that the applicant told you they are interested in this job.',
  })
  interestedConfirmed: true;

  @ApiProperty({ enum: CONTACT_CHANNELS })
  @IsIn(CONTACT_CHANNELS, { message: 'Choose how you reached the applicant.' })
  channel: ContactChannel;

  /** Answers to the job's pre-screening questions (T-888). Required for the mandatory ones. */
  @ApiPropertyOptional({ type: [PrescreenAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRESCREEN_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => PrescreenAnswerDto)
  answers?: PrescreenAnswerDto[];

  /**
   * Answers to the client's own submission fields (T-2519), field id to value, as in `POST /submissions`: the required
   * ones must be answered (400 `CLIENT_FIELDS_MISSING`).
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'string',
      maxLength: CLIENT_CUSTOM_FIELD_ANSWER_MAX,
    },
    description: 'Field id to answer text.',
  })
  @IsOptional()
  @ValidateBy(
    {
      name: 'isClientFieldAnswerMap',
      validator: { validate: isClientFieldAnswerMap },
    },
    { message: CLIENT_FIELD_ANSWERS_MESSAGE },
  )
  clientFieldAnswers?: Record<string, string>;

  /**
   * Put the applicant forward to this job instead of the one they applied for (T-2473); it must be in the caller's
   * scope. The application then shows this job's client as "Aligned for".
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  requirementId?: string;

  /**
   * Values for the agency's custom fields required at submission (T-2406, D-22406), field id to value, checked and
   * written on the new candidate by `CandidatesService.create` like the candidate form's `customFields`.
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
  customFields?: Record<string, string | number | boolean | null>;
}
