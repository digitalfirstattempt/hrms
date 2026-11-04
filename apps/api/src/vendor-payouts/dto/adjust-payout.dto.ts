import { MAX_PAYOUT_PAISE } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  NotEquals,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `POST /vendor-payouts/:id/adjust` (T-852, F-119, D-255): a signed correction to what a payout owes. A
 * deduction is negative, an addition positive. The adjustment and the audit row keep why, so the reason is required.
 */
export class AdjustPayoutDto {
  /** Signed integer paise, never zero. */
  @ApiProperty({
    type: 'integer',
    example: -50000,
    minimum: -MAX_PAYOUT_PAISE,
    maximum: MAX_PAYOUT_PAISE,
  })
  @IsInt({ message: 'Enter the adjustment in whole paise.' })
  @NotEquals(0, { message: 'The adjustment cannot be zero.' })
  @Min(-MAX_PAYOUT_PAISE, { message: 'The adjustment is too large.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The adjustment is too large.' })
  amountPaise: number;

  @ApiProperty({ example: 'Replacement fee held back.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for the adjustment.' })
  @IsNotEmpty({ message: 'Give a reason for the adjustment.' })
  @MaxLength(500)
  reason: string;
}
