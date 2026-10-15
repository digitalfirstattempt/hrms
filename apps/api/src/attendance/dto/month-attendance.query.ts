import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

/**
 * `GET /attendance/month`: one calendar month of one person's days. `userId` defaults to the
 * caller; someone outside their scope is 404.
 */
export class MonthAttendanceQuery {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId?: string;
}
