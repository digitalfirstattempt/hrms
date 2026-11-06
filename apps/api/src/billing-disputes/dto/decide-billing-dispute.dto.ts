import {
  BILLING_DISPUTE_OUTCOMES,
  BILLING_DISPUTE_TEXT_MAX,
  MAX_INVOICE_PAISE,
  type BillingDisputeOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** The resolution Accounts or the Owner put forward. A credit or debit needs the taxable amount; no change takes none. */
export class ProposeBillingDisputeDto {
  @ApiProperty({ enum: BILLING_DISPUTE_OUTCOMES })
  @IsIn(BILLING_DISPUTE_OUTCOMES, {
    message: 'Choose credit note, debit note or no change.',
  })
  outcome: BillingDisputeOutcome;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_INVOICE_PAISE,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the amount before tax.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise?: number;

  @ApiProperty({ maxLength: BILLING_DISPUTE_TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what was agreed with the client.' })
  @MaxLength(BILLING_DISPUTE_TEXT_MAX)
  note: string;
}

/** An approval; the note is optional. */
export class ApproveBillingDisputeDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: BILLING_DISPUTE_TEXT_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(BILLING_DISPUTE_TEXT_MAX)
  note?: string | null;
}

/** A decline sends the dispute back to open; the reason is required. */
export class DeclineBillingDisputeDto {
  @ApiProperty({ maxLength: BILLING_DISPUTE_TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is declined.' })
  @MaxLength(BILLING_DISPUTE_TEXT_MAX)
  note: string;
}

/** A withdrawal; the reason is required. */
export class WithdrawBillingDisputeDto {
  @ApiProperty({ maxLength: BILLING_DISPUTE_TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is withdrawn.' })
  @MaxLength(BILLING_DISPUTE_TEXT_MAX)
  note: string;
}
