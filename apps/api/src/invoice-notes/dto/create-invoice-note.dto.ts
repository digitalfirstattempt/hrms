import {
  INVOICE_NOTE_EXCESS_MODES,
  INVOICE_NOTE_KINDS,
  INVOICE_NOTE_REASONS,
  INVOICE_NOTE_TEXT_MAX,
  MAX_INVOICE_PAISE,
  type InvoiceNoteExcessMode,
  type InvoiceNoteKind,
  type InvoiceNoteReason,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/**
 * A credit or debit note against an issued invoice (T-858, D-285, D-286). `amountPaise` is the taxable value; the
 * API works the tax out from the invoice. A cancellation takes no amount: it credits the whole invoice.
 */
export class CreateInvoiceNoteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose an invoice.' })
  invoiceId: string;

  @ApiProperty({ enum: INVOICE_NOTE_KINDS })
  @IsIn(INVOICE_NOTE_KINDS, { message: 'Choose credit note or debit note.' })
  kind: InvoiceNoteKind;

  @ApiProperty({ enum: INVOICE_NOTE_REASONS })
  @IsIn(INVOICE_NOTE_REASONS, { message: 'Choose a reason.' })
  reason: InvoiceNoteReason;

  /** Integer paise before tax, at least 1. Left out for a cancellation. */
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

  /** The part of `amountPaise` that is a pure-agent reimbursement, outside GST value (T-1200, D-1135). Needs an invoice that has one. */
  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_INVOICE_PAISE,
    description:
      'Part of the amount that is a pure-agent reimbursement: carries no GST.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the part without GST in whole paise.' })
  @Min(1, { message: 'The part without GST must be more than zero.' })
  @Max(MAX_INVOICE_PAISE, { message: 'That amount is too large.' })
  exemptPaise?: number;

  /** Required when a credit is more than the invoice still owes (D-981): keep the rest as client credit or refund it. */
  @ApiPropertyOptional({ enum: INVOICE_NOTE_EXCESS_MODES })
  @IsOptional()
  @IsIn(INVOICE_NOTE_EXCESS_MODES, {
    message: 'Choose held as client credit or refunded.',
  })
  excessMode?: InvoiceNoteExcessMode;

  /**
   * The invoice line of the candidate a replacement credit note is for (T-2524, D-22523): one of
   * `GET /invoice-notes/replacement-lines`. Required when there are several, filled in when there is one; refused on any
   * other note.
   */
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The candidate line a replacement credit note is for. Needed when several candidates on the invoice dropped or have a replacement case; left out, the only such one is taken.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a candidate on this invoice.' })
  invoiceLineId?: string | null;

  @ApiProperty({
    example: 'Fee billed at 8.33% of CTC; the agreed rate is 8%.',
    maxLength: INVOICE_NOTE_TEXT_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what this note corrects.' })
  @MaxLength(INVOICE_NOTE_TEXT_MAX)
  description: string;
}
