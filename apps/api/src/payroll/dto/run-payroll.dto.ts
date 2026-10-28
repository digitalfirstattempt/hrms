import { MONTH_PATTERN } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, Matches } from 'class-validator';
import { trim } from '../../common/text.js';

/**
 * `POST /payslips/run`: writes payslips for everyone paid monthly (`month`, D-027) or, with `week`, for everyone paid
 * weekly (T-506, D-093). Exactly one of the two.
 */
export class RunPayrollDto {
  /** The calendar month paid for, `YYYY-MM`. Not later than the current month in India. */
  @ApiPropertyOptional({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @IsOptional()
  @Transform(trim)
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month?: string;

  /** The week paid for, as its Monday, `YYYY-MM-DD`. Not later than today in India. */
  @ApiPropertyOptional({ example: '2026-10-05', format: 'date' })
  @IsOptional()
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose the week as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Choose the week as a date.' })
  week?: string;
}
