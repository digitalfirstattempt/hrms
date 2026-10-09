import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import { trim } from '../../common/text.js';

/** `YYYY-MM` with a real month number (01–12). */
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `POST /payslips/run`: writes the month's payslips for everyone paid monthly (D-027). */
export class RunPayrollDto {
  /** The calendar month paid for, `YYYY-MM`. Not later than the current month in India. */
  @ApiProperty({ example: '2026-10', pattern: MONTH.source })
  @Transform(trim)
  @Matches(MONTH, { message: 'Choose the month as YYYY-MM.' })
  month: string;
}
