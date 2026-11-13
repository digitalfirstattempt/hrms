import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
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
}
