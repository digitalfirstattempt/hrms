import { LOGIN_WINDOW_REASON_MAX } from '@fa/shared';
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

/** `POST /login-windows` (T-1635, D-1642). The approver is the session user, never a field. */
export class CreateLoginWindowDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a person from the list.' })
  userId: string;

  /** First day, India time, today or later. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-14' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the start as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real start date.' })
  startDate: string;

  /** Last day, included. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-15' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the end as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real end date.' })
  endDate: string;

  @ApiProperty({ maxLength: LOGIN_WINDOW_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Enter a reason.' })
  @IsNotEmpty({ message: 'Enter a reason.' })
  @MaxLength(LOGIN_WINDOW_REASON_MAX, {
    message: `The reason can be at most ${LOGIN_WINDOW_REASON_MAX} characters.`,
  })
  reason: string;
}
