import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

export class PayrollCycleMonthQuery {
  @ApiProperty({ example: '2026-11' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  /** The cycle of this person, from the most specific scope with a version (T-2149); left out, the agency's. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId?: string;
}
