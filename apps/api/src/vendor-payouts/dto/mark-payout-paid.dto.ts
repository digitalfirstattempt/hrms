import {
  MAX_PAYOUT_APPROVAL_REASON,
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
 * `POST /vendor-payouts/:id/pay` (T-514, D-100, T-852, D-255): one payment against a payout. With no
 * `amountPaise` it pays what is still owed; a smaller amount is a part payment and the payout stays
 * `DUE` until the payments add up to what it owes. Who paid is the session user, never the body. The
 * TDS withheld may not pass this payment's amount.
 */
export class MarkPayoutPaidDto {
  /** Gross paise of this payment, TDS included; at most what is still owed. Leave out to pay all of it. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The amount is too large.' })
  amountPaise?: number | null;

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

  /** Tax withheld from the vendor (TDS) in this payment, integer paise, at most the payment's amount. Leave out for none. */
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

  /** Owner only (T-1210, D-902): why a payout that is not eligible is paid anyway; kept on the payout's event row. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_PAYOUT_APPROVAL_REASON,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PAYOUT_APPROVAL_REASON, {
    message: `The reason can be at most ${MAX_PAYOUT_APPROVAL_REASON} characters.`,
  })
  overrideReason?: string | null;
}
