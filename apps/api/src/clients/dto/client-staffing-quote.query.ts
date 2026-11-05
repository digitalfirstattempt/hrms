import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class ClientStaffingQuoteQuery {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
