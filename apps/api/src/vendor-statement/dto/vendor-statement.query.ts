import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Query of the vendor statement and its CSV (T-853, F-120, D-237). `from` and `to` are India
 * business days, both inclusive; either may be left out for an open end. The CSV ignores the page.
 */
export class VendorStatementQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;
}
