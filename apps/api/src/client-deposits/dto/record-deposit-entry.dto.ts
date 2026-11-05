import {
  DEPOSIT_NOTE_MAX,
  DEPOSIT_RECORDABLE_KINDS,
  DEPOSIT_REFERENCE_MAX,
  MAX_INVOICE_PAISE,
  PAYMENT_METHODS,
  type DepositRecordableKind,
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
 * `POST /client-deposits/:id/entries` (T-907, D-313): one ledger row. RECEIVED adds more money; OFFSET settles an
 * invoice of the same client from the balance (`invoiceId` required); REFUND and FORFEIT take money out.
 * The API checks the amount against the balance, and an offset against what the invoice owes.
 */
export class RecordDepositEntryDto {
  @ApiProperty({ enum: DEPOSIT_RECORDABLE_KINDS })
  @IsIn(DEPOSIT_RECORDABLE_KINDS, { message: 'Choose what happened.' })
  kind: DepositRecordableKind;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INVOICE_PAISE })
  @IsInt({ message: 'Enter the amount.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  /** Business date it happened, `YYYY-MM-DD`, not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-03' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date as YYYY-MM-DD.' })
  occurredOn: string;

  /** The invoice an OFFSET settles; leave out for every other kind. */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid invoice.' })
  invoiceId?: string | null;

  @ApiPropertyOptional({ enum: PAYMENT_METHODS, nullable: true })
  @IsOptional()
  @IsIn(PAYMENT_METHODS, { message: 'Choose how it was paid.' })
  method?: PaymentMethod | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: DEPOSIT_REFERENCE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(DEPOSIT_REFERENCE_MAX)
  reference?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: DEPOSIT_NOTE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(DEPOSIT_NOTE_MAX)
  note?: string | null;
}
