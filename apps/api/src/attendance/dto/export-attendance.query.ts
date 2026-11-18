import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `GET /attendance/export/day` (T-2043): one row per person in scope on this India business day. */
export class DayAttendanceExportQuery {
  @ApiProperty({ type: String, format: 'date' })
  @Matches(DATE, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date.' })
  date: string;
}

/** `GET /attendance/export/month` (T-2043): one row of totals per person in scope for this month. */
export class MonthAttendanceExportQuery {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
