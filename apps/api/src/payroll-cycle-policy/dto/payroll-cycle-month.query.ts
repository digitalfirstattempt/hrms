import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class PayrollCycleMonthQuery {
  @ApiProperty({ example: '2026-11' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
