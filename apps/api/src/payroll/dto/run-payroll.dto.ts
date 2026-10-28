import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, Matches, ValidateIf } from 'class-validator';
import { trim } from '../../common/text.js';

/** `YYYY-MM-DD`; year 0000 is refused because the database has no such year. */
const WEEK_PATTERN = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

/**
 * `POST /payslips/run`: writes payslips for everyone paid monthly (`month`, D-027) or, with `week`, for everyone paid
 * weekly (T-506, D-093). Exactly one of the two: the controller refuses none or both. A field that is sent (null included) must be valid, so `null`
 * is a 400 here, never a value the service sees.
 */
export class RunPayrollDto {
  /** The calendar month paid for, `YYYY-MM`. Not later than the current month in India. */
  @ApiPropertyOptional({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month?: string;

  /** The week paid for, as its Monday, `YYYY-MM-DD`. Not later than today in India. */
  @ApiPropertyOptional({ example: '2026-10-05', format: 'date' })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trim)
  @Matches(WEEK_PATTERN, { message: 'Choose the week as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Choose the week as a date.' })
  week?: string;
}
