import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

/**
 * `GET /attendance/month`: one calendar month of one person's days. `userId` defaults to the
 * caller; someone outside their scope is 404.
 */
export class MonthAttendanceQuery {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'Enter the month as YYYY-MM.',
  })
  month: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId?: string;
}
