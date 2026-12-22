import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `GET /attendance/export/day` (T-2043): one row per person in scope on this India business day. */
export class DayAttendanceExportQuery {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description:
      "The day. Left out: each person's own business day now, so an overnight shift after midnight still shows the day it started.",
  })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date.' })
  date?: string;
}

/** `GET /attendance/export/month` (T-2043): one row of totals per person in scope for this month. */
export class MonthAttendanceExportQuery {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
