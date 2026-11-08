import {
  MAX_INVOICE_LINES,
  SITE_NAME_MAX,
  MAX_STAFFING_ADJUSTMENTS,
  MONTH_PATTERN,
  STAFFING_ADJUSTMENT_TEXT_MAX,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  Max,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A signed line the person raising the invoice adds: a credit (negative) or an extra charge, integer paise, never zero. */
export class StaffingAdjustmentDto {
  @ApiProperty({ maxLength: STAFFING_ADJUSTMENT_TEXT_MAX })
  @Transform(trim)
  @IsString({ message: 'Describe the adjustment.' })
  @Matches(/\S/, { message: 'Describe the adjustment.' })
  @MaxLength(STAFFING_ADJUSTMENT_TEXT_MAX, {
    message: `Keep the description to ${STAFFING_ADJUSTMENT_TEXT_MAX} characters.`,
  })
  description: string;

  @ApiProperty({
    description:
      'Integer paise before GST. Negative takes money off (a credit), positive adds a charge. Not zero.',
  })
  @IsInt({ message: 'Enter the adjustment in whole paise.' })
  @NotEquals(0, { message: 'An adjustment can not be zero.' })
  @Min(-100_000_000_000, { message: 'That adjustment is too large.' })
  @Max(100_000_000_000, { message: 'That adjustment is too large.' })
  amountPaise: number;
}

/**
 * `POST /invoices/staffing/preview` and `POST /invoices/staffing` (T-901, F-168, D-348): one client and one month. The
 * people, the costs, the fee and the tax are worked out by the API from the cost sheet and the fee terms in force on that
 * month, never sent. Leave the dates out for today (India) and the client's credit days after it.
 */
export class StaffingInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiProperty({
    example: '2026-10',
    description: 'The month to bill, YYYY-MM.',
  })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: SITE_NAME_MAX,
    description:
      'The site to invoice, for a client billed one invoice per site (T-910, D-405): required then, refused for a client billed one invoice for every site.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(SITE_NAME_MAX)
  site?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(DATE, { message: 'Enter the invoice date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real invoice date.' })
  invoiceDate?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(DATE, { message: 'Enter the due date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real due date.' })
  dueDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  @ApiPropertyOptional({
    type: [StaffingAdjustmentDto],
    maxItems: MAX_STAFFING_ADJUSTMENTS,
    description:
      'Signed lines on top of the cost and fee, taxed with the rest. Credit and debit notes are not carried (D-350).',
  })
  @IsOptional()
  @IsArray({ message: 'Adjustments must be a list.' })
  @ArrayMaxSize(MAX_STAFFING_ADJUSTMENTS, {
    message: `Add at most ${MAX_STAFFING_ADJUSTMENTS} adjustments.`,
  })
  @ValidateNested({ each: true })
  @Type(() => StaffingAdjustmentDto)
  adjustments?: StaffingAdjustmentDto[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_INVOICE_LINES,
    description:
      'The client-approved overtime, incentives and reimbursements of the month to bill (T-906, D-387). A preview leaves it out to tick every available one. A raise must send it (the previewed ones; an empty list bills none) when any are available, else 400.',
  })
  @IsOptional()
  @IsArray({ message: 'Extras must be a list.' })
  @ArrayMaxSize(MAX_INVOICE_LINES, { message: 'Too many amounts.' })
  @ArrayUnique({ message: 'An amount is listed twice.' })
  @IsUUID('all', { each: true, message: 'Choose valid amounts.' })
  extraIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_STAFFING_ADJUSTMENTS,
    description:
      "Credit and debit notes of this client to carry onto this invoice as signed lines (T-1073, D-1160): an unpaid debit note, or a credit note's held excess. Leave out to carry none. Each note is carried once; a supplementary invoice carries none.",
  })
  @IsOptional()
  @IsArray({ message: 'Notes must be a list.' })
  @ArrayMaxSize(MAX_STAFFING_ADJUSTMENTS, {
    message: `Carry at most ${MAX_STAFFING_ADJUSTMENTS} notes.`,
  })
  @ArrayUnique({ message: 'A note is listed twice.' })
  @IsUUID('all', { each: true, message: 'Choose valid notes.' })
  noteIds?: string[];

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Raise a supplementary invoice (T-1203, D-1143): only client-approved amounts not yet billed, for a month that already has a live staffing invoice. No fee, no minimum, no site, no adjustments. A month may carry several.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Supplementary must be true or false.' })
  supplementary?: boolean;
}

/** `GET /invoices/staffing/sites`: the client and the month whose sites to list. */
export class StaffingSitesQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiProperty({ example: '2026-10', description: 'The month, YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}
