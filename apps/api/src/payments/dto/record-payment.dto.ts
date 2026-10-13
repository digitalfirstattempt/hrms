import {
  MAX_INVOICE_PAISE,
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
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * `POST /payments`: money a client paid against one invoice (T-502, D-039). The recorder is the
 * session user, never the body. Cash and TDS together may not pass what is still due on the invoice.
 */
export class RecordPaymentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an invoice.' })
  invoiceId: string;

  /** Cash received, integer paise: ₹450.50 is 45050. */
  @ApiProperty({ minimum: 1, maximum: MAX_INVOICE_PAISE, example: 4500000 })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;

  /** Tax the client withheld (TDS), integer paise. It settles the invoice but was not received. Leave out for none. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: MAX_INVOICE_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the TDS in whole paise.' })
  @Min(0, { message: 'The TDS cannot be negative.' })
  @Max(MAX_INVOICE_PAISE, { message: 'The TDS is too large.' })
  tdsPaise?: number | null;

  /** Business date the money arrived, `YYYY-MM-DD`; not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-10-13' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date received as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real date received as YYYY-MM-DD.' },
  )
  receivedOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsIn(PAYMENT_METHODS, { message: 'Choose how it was paid.' })
  method: PaymentMethod;

  /** Cheque number, UTR or another reference. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
