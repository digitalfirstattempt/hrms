import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

/** `GET /daily-counts/me` and `GET /daily-counts/people/:userId`: which month. Defaults to this month in India. */
export class DailyCountsQuery {
  @ApiPropertyOptional({ type: String, example: '2026-10' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;
}
