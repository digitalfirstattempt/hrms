import {
  DEPOSIT_KINDS,
  DEPOSIT_NOTE_MAX,
  DEPOSIT_REFERENCE_MAX,
  DEPOSIT_TITLE_MAX,
  MAX_INVOICE_PAISE,
  PAYMENT_METHODS,
  type DepositKind,
  type PaymentMethod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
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
 * `POST /client-deposits` (T-907, D-312): opens a deposit or advance with the money first received. The balance
 * is the ledger's sum, so there is no balance field. Who opened it is the session user.
 */
export class CreateDepositDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  /** One of this client's agreements, when the money is held against a contract. */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid agreement.' })
  agreementId?: string | null;

  @ApiProperty({ enum: DEPOSIT_KINDS })
  @IsIn(DEPOSIT_KINDS, { message: 'Choose a deposit or an advance.' })
  kind: DepositKind;

  @ApiProperty({
    example: 'Staffing deposit, 2026',
    maxLength: DEPOSIT_TITLE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give this a title.' })
  @MaxLength(DEPOSIT_TITLE_MAX)
  title: string;

  /** Integer paise received now, 1 or more. */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INVOICE_PAISE })
  @IsInt({ message: 'Enter the amount received.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  /** Business date the money arrived, `YYYY-MM-DD`, not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-03' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date received as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real date received as YYYY-MM-DD.' },
  )
  receivedOn: string;

  @ApiPropertyOptional({ enum: PAYMENT_METHODS, nullable: true })
  @IsOptional()
  @IsIn(PAYMENT_METHODS, { message: 'Choose how it was paid.' })
  method?: PaymentMethod | null;

  /** UTR, cheque number or another reference. */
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

  /** ADVANCE only: offset this balance against every later staffing invoice of the client until it runs out (T-1154, D-1142). */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @IsBoolean({ message: 'Choose whether to offset invoices automatically.' })
  autoOffset?: boolean;

  /** ADVANCE only: the last day the advance is offset against invoices, `YYYY-MM-DD`; empty = no expiry. */
  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @Transform(trimOrNull)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the expiry as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real expiry date.' })
  expiresOn?: string | null;
}
