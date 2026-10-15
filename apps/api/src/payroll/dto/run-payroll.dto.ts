import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /payslips/run`: writes the month's payslips for everyone paid monthly (D-027). */
export class RunPayrollDto {
  /** The calendar month paid for, `YYYY-MM`. Not later than the current month in India. */
  @ApiProperty({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @Transform(trim)
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;
}
