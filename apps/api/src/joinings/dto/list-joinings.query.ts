import {
  JOINING_STATUSES,
  MONTH_PATTERN,
  type JoiningStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `month` (`YYYY-MM`) or `from` / `to` (`YYYY-MM-DD`, both included) narrow the joining date.
 * `q` matches the candidate's name, the job title or the client's name. Soonest date first.
 */
export class ListJoiningsQuery extends PaginationQuery {
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the first day as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real first day.' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the last day as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real last day.' })
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId?: string;

  /** Only placements that were Joined and then Dropped (T-1638). */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  droppedAfterJoining?: boolean;

  /** Only joinings at one client (T-2102). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  /**
   * Only placements that can replace a dropped one (T-2102): Joined now (Active included) and not already linked as
   * the replacement of a case.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  replacementChoice?: boolean;

  /** Only confirmed joinings (T-2361): the candidate is at Joined now, Active included (`JOINED_JOINING`). */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  joined?: boolean;

  /**
   * Only dropped placements, before or after joining (T-2362, D-22362): the candidate is at Dropped now. Latest drop
   * day first.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  dropped?: boolean;

  /**
   * Billed or not (T-2464, D-22464a): `true` only placements on an in-force invoice line (not archived, invoice not
   * void), `false` only those on none. Left out lists both.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Choose billed or not billed.' })
  billed?: boolean;

  /** Only joinings at one status (T-2061, D-2190). */
  @ApiPropertyOptional({ enum: JOINING_STATUSES })
  @IsOptional()
  @IsIn(JOINING_STATUSES, { message: 'Choose a valid joining status.' })
  status?: JoiningStatus;
}
