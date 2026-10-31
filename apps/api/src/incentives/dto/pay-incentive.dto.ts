import { PAYMENT_METHODS, type PaymentMethod } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * `POST /incentives/:id/pay` (T-783, D-116): pays an approved incentive by hand, outside payroll.
 * Who paid is the session user. Without this the monthly payroll run pays it on the payslip.
 */
export class PayIncentiveDto {
  /** The day the money was sent, `YYYY-MM-DD`; not in the future and not before the day it was approved. */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-03' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date paid as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real date paid as YYYY-MM-DD.' },
  )
  paidOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsIn(PAYMENT_METHODS, { message: 'Choose how it was paid.' })
  method: PaymentMethod;

  /** UTR, cheque number or another reference. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string | null;
}
