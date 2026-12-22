import {
  ELIGIBILITY_OVERRIDE_REASON_MAX,
  GST_STATES,
  MAX_INVOICE_LINES,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `POST /invoices`: bills the given joinings of one client. The fee, GST and totals are worked out
 * by the API, never sent. The body names joinings or selected submissions, by the client's fee model (D-052). Leave `invoiceDate` out for today (India) and `dueDate` out for the client's credit days after it (else the default due days).
 */
export class CreateInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_INVOICE_LINES,
    description:
      'The joinings to bill (a client billed per joining), from `GET /invoices/billable-joinings`. Send this or `submissionIds`, never both.',
  })
  @IsOptional()
  @IsArray({ message: 'Choose the joinings to bill.' })
  @ArrayMinSize(1, { message: 'Choose at least one joining to bill.' })
  @ArrayMaxSize(MAX_INVOICE_LINES, {
    message: `One invoice can bill at most ${MAX_INVOICE_LINES} joinings.`,
  })
  @ArrayUnique({ message: 'A joining can only be billed once.' })
  @IsUUID('all', { each: true, message: 'Choose valid joinings.' })
  joiningIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_INVOICE_LINES,
    description:
      'The selected candidates to bill (a client billed per selection, D-052): the `submissionId` of items of `GET /invoices/billable-joinings` with `feeModel` PER_SELECTION. Send this or `joiningIds`, never both.',
  })
  @IsOptional()
  @IsArray({ message: 'Choose the candidates to bill.' })
  @ArrayMinSize(1, { message: 'Choose at least one candidate to bill.' })
  @ArrayMaxSize(MAX_INVOICE_LINES, {
    message: `One invoice can bill at most ${MAX_INVOICE_LINES} candidates.`,
  })
  @ArrayUnique({ message: 'A candidate can only be billed once.' })
  @IsUUID('all', { each: true, message: 'Choose valid candidates.' })
  submissionIds?: string[];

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
    type: String,
    nullable: true,
    enum: GST_STATES.map((state) => state.code),
    description:
      'The place of supply as a GST state code (T-1908, D-1908), e.g. `29`. Leave it out for the state of the client GSTIN. An invoice is inter-state (IGST) when this state differs from the state of our GSTIN.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsIn(GST_STATES.map((state) => state.code), {
    message: 'Choose a state for the place of supply.',
  })
  placeOfSupplyCode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: ELIGIBILITY_OVERRIDE_REASON_MAX,
    description:
      'Owner only (D-241). Bills past soft eligibility failures (billing period still open, joining date not reached, client on hold or closed) and is stored with the invoice (table `invoice_eligibility_overrides`, who, when, why). Hard failures are never overridden.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(ELIGIBILITY_OVERRIDE_REASON_MAX)
  overrideReason?: string | null;

  @ApiPropertyOptional({
    description:
      'Bills a replacement in full although the placement it replaces is already billed and not credited (T-2506, D-22506). Without it such a raise is a 409 with code `REPLACEMENT_ALREADY_BILLED`. The confirmation is kept on the invoice line.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Confirm billing the replacement with yes or no.' })
  confirmReplacementBilling?: boolean;
}
