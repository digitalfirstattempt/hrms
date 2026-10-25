import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/** `GET /payslips/cost-report` (T-754, D-084): the month to total, `YYYY-MM`. */
export class PayrollCostReportQuery {
  @ApiProperty({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;
}
