import {
  MAX_PAYOUT_PAISE,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * `POST /vendor-payouts/:id/pay` (T-514, D-100): the one payment that settles a payout, always
 * its whole amount (no instalments). Who paid is the session user, never the body. The TDS
 * withheld may not pass the payout's amount.
 */
export class MarkPayoutPaidDto {
  /** Business date the money was sent, `YYYY-MM-DD`; not in the future and not before the joining date. */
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

  /** Tax withheld from the vendor (TDS), integer paise, at most the payout's amount. Leave out for none. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_PAYOUT_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the TDS in whole paise.' })
  @Min(0, { message: 'The TDS cannot be negative.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The TDS is too large.' })
  tdsPaise?: number | null;

  /** The vendor's own invoice number for this placement. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  vendorInvoiceNo?: string | null;
}
