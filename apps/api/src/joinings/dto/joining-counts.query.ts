import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

/**
 * `GET /joinings/counts` (T-2463): `month` (`YYYY-MM`) is the month the page shows; the month cards and the ratio
 * count it, and their change line the month before. Left out, it is the current India month.
 */
export class JoiningCountsQuery {
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;
}
