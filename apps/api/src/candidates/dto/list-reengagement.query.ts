import {
  REENGAGE_CONTACT_FILTERS,
  REENGAGE_DEFAULT_IDLE_DAYS,
  REENGAGE_MAX_IDLE_DAYS,
  type ReengageContactFilter,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';
import { MAX_NOTICE_PERIOD_DAYS } from './create-candidate.dto.js';

/**
 * The re-engagement list (T-843, F-110, D-184). `q` is the candidate search of the candidate list
 * (name, email, company, phone digits, code) and also matches the title of a requirement the
 * candidate was submitted to. Candidates with a live pipeline, archived ones, partner agency
 * candidates and those marked do not contact are never listed.
 */
export class ListReengagementQuery extends PaginationQuery {
  /** Candidates whose current location contains this text, ignoring case. */
  @ApiPropertyOptional({ type: String, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  /** At least this much experience, in whole months. Unknown experience is left out. */
  @ApiPropertyOptional({ minimum: 0, maximum: 1200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Experience must be a whole number of months.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(1200, { message: 'Experience can be at most 1200 months.' })
  minExperienceMonths?: number;

  /** At most this much experience, in whole months. Unknown experience is left out. */
  @ApiPropertyOptional({ minimum: 0, maximum: 1200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Experience must be a whole number of months.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(1200, { message: 'Experience can be at most 1200 months.' })
  maxExperienceMonths?: number;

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

  /** Nothing happened to the candidate for at least this many days (added, or last submission change). */
  @ApiPropertyOptional({
    minimum: 0,
    maximum: REENGAGE_MAX_IDLE_DAYS,
    default: REENGAGE_DEFAULT_IDLE_DAYS,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Idle days must be a whole number.' })
  @Min(0, { message: 'Idle days cannot be negative.' })
  @Max(REENGAGE_MAX_IDLE_DAYS, {
    message: `Idle days can be at most ${REENGAGE_MAX_IDLE_DAYS}.`,
  })
  idleDays?: number;

  @ApiPropertyOptional({
    enum: REENGAGE_CONTACT_FILTERS,
    default: 'ready',
  })
  @IsOptional()
  @IsIn(REENGAGE_CONTACT_FILTERS, {
    message: 'Choose a contact filter from the list.',
  })
  contact?: ReengageContactFilter;
}
