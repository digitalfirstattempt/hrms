import {
  BILLING_DISPUTE_KINDS,
  BILLING_DISPUTE_REASONS,
  BILLING_DISPUTE_TEXT_MAX,
  MAX_INVOICE_PAISE,
  type BillingDisputeKind,
  type BillingDisputeReason,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** A client's dispute or deduction on an issued invoice (T-909, D-378). `amountPaise` is the taxable value contested. */
export class CreateBillingDisputeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an invoice.' })
  invoiceId: string;

  @ApiProperty({ enum: BILLING_DISPUTE_KINDS })
  @IsIn(BILLING_DISPUTE_KINDS, { message: 'Choose dispute or deduction.' })
  kind: BillingDisputeKind;

  @ApiProperty({ enum: BILLING_DISPUTE_REASONS })
  @IsIn(BILLING_DISPUTE_REASONS, { message: 'Choose a reason.' })
  reason: BillingDisputeReason;

  /** Integer paise before tax, at least 1 and at most the invoice's taxable value. */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_INVOICE_PAISE })
  @IsInt({ message: 'Enter the amount before tax.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  amountPaise: number;

  @ApiProperty({
    example: 'Client says 3 of the 20 people were not deployed in October.',
    maxLength: BILLING_DISPUTE_TEXT_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what the client disputes.' })
  @MaxLength(BILLING_DISPUTE_TEXT_MAX)
  description: string;
}
