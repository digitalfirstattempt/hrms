import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `POST /leaves`: the caller asks for leave on whole days, first to last both included. It starts
 * `PENDING`; whose leave it is comes from the session, never the body. The service checks the
 * order of the dates, the length (`MAX_LEAVE_DAYS`), the leave type and the yearly balance (T-419).
 */
export class CreateLeaveDto {
  @ApiProperty({
    format: 'uuid',
    description: 'A leave type in use (`GET /leaves/balances`).',
  })
  @IsUUID('all', { message: 'Choose a leave type.' })
  leaveTypeId: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-10-20' })
  @Transform(trim)
  @Matches(DATE, { message: 'Enter the first day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real first day.' })
  startDate: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-10-21' })
  @Transform(trim)
  @Matches(DATE, { message: 'Enter the last day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real last day.' })
  endDate: string;

  @ApiProperty({ example: 'Family function in Jaipur' })
  @Transform(trim)
  @IsString({ message: 'Say why you need the leave.' })
  @IsNotEmpty({ message: 'Say why you need the leave.' })
  @MaxLength(500)
  reason: string;
}
