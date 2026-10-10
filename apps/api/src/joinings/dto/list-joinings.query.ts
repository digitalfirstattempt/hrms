import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `month` (`YYYY-MM`) or `from` / `to` (`YYYY-MM-DD`, both included) narrow the joining date.
 * `q` matches the candidate's name, the job title or the client's name. Soonest date first.
 */
export class ListJoiningsQuery extends PaginationQuery {
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'Enter the month as YYYY-MM.',
  })
  month?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the first day as YYYY-MM-DD.',
  })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the last day as YYYY-MM-DD.',
  })
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId?: string;
}
