import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the employee's name or email. Newest month first, then by code. */
export class ListPayslipsQuery extends PaginationQuery {
  /** Only this month's payslips, `YYYY-MM`. */
  @ApiPropertyOptional({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month?: string;
}
