import {
  CANDIDATE_AGE_MAX,
  CANDIDATE_GENDERS,
  CANDIDATE_SOURCES,
  CONTACT_OUTCOMES,
  STAGES,
  type ContactOutcome,
  SUBMISSION_STATUSES,
  type CandidateGender,
  type CandidateSource,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';
import { MAX_NOTICE_PERIOD_DAYS } from './create-candidate.dto.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `q` matches the name, email or current company (ignoring case), the phone number (by its
 * digits, at least 3) or the code (`CAND-0012` or `12`). Archived candidates are left out.
 * Newest first.
 */
export class ListCandidatesQuery extends PaginationQuery {
  /** Candidates whose current location contains this text, ignoring case. Empty is no filter. */
  @ApiPropertyOptional({ type: String, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  /** Candidates whose qualification contains this text, ignoring case (T-2467). Empty is no filter. */
  @ApiPropertyOptional({ type: String, example: 'B.Com' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'Qualification can be at most 80 characters.' })
  education?: string | null;

  /** Candidates whose industry contains this text, ignoring case (T-2467). Empty is no filter. */
  @ApiPropertyOptional({ type: String, example: 'Banking' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'Industry can be at most 80 characters.' })
  sector?: string | null;

  /** Candidates who can join within this many days. Unknown notice periods are left out. */
  @ApiPropertyOptional({ minimum: 0, maximum: MAX_NOTICE_PERIOD_DAYS })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Notice period must be a whole number of days.' })
  @Min(0, { message: 'Notice period cannot be negative.' })
  @Max(MAX_NOTICE_PERIOD_DAYS, {
    message: `Notice period can be at most ${MAX_NOTICE_PERIOD_DAYS} days.`,
  })
  maxNoticePeriodDays?: number;

  /** Only candidates this recruiter owns. Never widens the caller's scope (T-2048). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid owner.' })
  ownerId?: string;

  /** Only candidates with a live submission the caller can see in this stage (T-2048). */
  @ApiPropertyOptional({ enum: STAGES })
  @IsOptional()
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage?: Stage;

  /** Only candidates with a live submission the caller can see at this status within its stage (T-1904); with `stage` or `clientId`, the same submission. */
  @ApiPropertyOptional({ enum: SUBMISSION_STATUSES })
  @IsOptional()
  @IsIn(SUBMISSION_STATUSES, { message: 'Choose a valid status.' })
  status?: SubmissionStatus;

  /** Only candidates with a live submission the caller can see on a job of this client (T-2048); with `stage`, the same submission. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  /** Only candidates this vendor submitted (T-2048). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;

  /** Only candidates from this source (T-2056). */
  @ApiPropertyOptional({ enum: CANDIDATE_SOURCES })
  @IsOptional()
  @IsIn(CANDIDATE_SOURCES, { message: 'Choose a valid source.' })
  source?: CandidateSource;

  /** Only candidates of this gender (T-2056). */
  @ApiPropertyOptional({ enum: CANDIDATE_GENDERS })
  @IsOptional()
  @IsIn(CANDIDATE_GENDERS, { message: 'Choose male, female or other.' })
  gender?: CandidateGender;

  /** Candidates this age or older today, India (T-2056). Unknown birth dates are left out. */
  @ApiPropertyOptional({ minimum: 0, maximum: CANDIDATE_AGE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Enter the lowest age in whole years.' })
  @Min(0, { message: 'The lowest age cannot be negative.' })
  @Max(CANDIDATE_AGE_MAX, {
    message: `The lowest age can be at most ${CANDIDATE_AGE_MAX}.`,
  })
  minAge?: number;

  /** Candidates this age or younger today, India (T-2056). Unknown birth dates are left out. */
  @ApiPropertyOptional({ minimum: 0, maximum: CANDIDATE_AGE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Enter the highest age in whole years.' })
  @Min(0, { message: 'The highest age cannot be negative.' })
  @Max(CANDIDATE_AGE_MAX, {
    message: `The highest age can be at most ${CANDIDATE_AGE_MAX}.`,
  })
  maxAge?: number;

  /** Candidates added on or after this India day, `YYYY-MM-DD` (T-2335, ORG-028). */
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  createdFrom?: string;

  /** Candidates added on or before this India day, `YYYY-MM-DD`; with `createdFrom`, both inclusive (T-2335, ORG-028). */
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  createdTo?: string;

  /**
   * The Not interested view (T-2358, D-22358): only candidates whose newest call outcome is Not interested or with a
   * submission the caller can see dropped as Not interested, Rejected or No show. Each row then carries `drop`.
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  notInterested?: boolean;

  /**
   * In pipeline (T-2476, D-22475): `true` keeps candidates with a live submission the caller can see that is not
   * Dropped or Joined, `false` keeps those without one. Left out is no filter.
   */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'In pipeline must be true or false.' })
  inPipeline?: boolean;

  /** Only candidates whose newest contact has this outcome (T-2458, D-22458); within the caller's scope. */
  @ApiPropertyOptional({ enum: CONTACT_OUTCOMES })
  @IsOptional()
  @IsIn(CONTACT_OUTCOMES, { message: 'Choose a valid last outcome.' })
  lastOutcome?: ContactOutcome;

  /** A live custom field (`GET /candidate-fields`) to filter by; needs `customValue` (T-986). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid field.' })
  customField?: string;

  /** The value that field must have: exact for choice, number, date and yes/no (`true` or `false`), contains for text. */
  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customValue?: string | null;

  /** Order by this live custom field instead of newest first; candidates with no value come last. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid field.' })
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'], { message: 'Sort ascending or descending.' })
  sortDir?: 'asc' | 'desc';
}
