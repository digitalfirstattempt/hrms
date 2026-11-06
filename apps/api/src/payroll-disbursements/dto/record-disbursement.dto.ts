import {
  DISBURSEMENT_OUTCOMES,
  MAX_DISBURSEMENT_REASON,
  MAX_DISBURSEMENT_REFERENCE,
  type DisbursementOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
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

/** A bank reference is compared and stored trimmed and upper-case, so `utr1` and `UTR1 ` are the same payment (D-339). */
const reference = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** The day format every disbursement date travels as. */
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** More than any one person's monthly net, so a typo of extra zeros is refused before the payslip is read. */
export const MAX_DISBURSEMENT_PAISE = 2_000_000_000;

/** Fields every bank payment names: the bank's reference and the day. */
export class DisbursementReferenceFields {
  @ApiProperty({
    example: 'UTR2026110512345',
    maxLength: MAX_DISBURSEMENT_REFERENCE,
  })
  @Transform(reference)
  @IsString({ message: 'Enter the bank reference.' })
  @IsNotEmpty({ message: 'Enter the bank reference.' })
  @MaxLength(MAX_DISBURSEMENT_REFERENCE, {
    message: `The reference can be at most ${MAX_DISBURSEMENT_REFERENCE} characters.`,
  })
  reference: string;

  /** The day the bank paid or refused it, `YYYY-MM-DD`; not in the future. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-05' })
  @Transform(trim)
  @Matches(DAY, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date as YYYY-MM-DD.' })
  paidOn: string;
}

/**
 * `POST /payroll-disbursements` (T-902, D-339): one bank payment, or one the bank refused, against one payslip. The
 * recorder comes from the session. A refusal needs the bank's reason; a payment must not take the total past the net.
 */
export class RecordDisbursementDto extends DisbursementReferenceFields {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a payslip.' })
  payslipId: string;

  @ApiProperty({ enum: DISBURSEMENT_OUTCOMES })
  @IsIn(DISBURSEMENT_OUTCOMES, { message: 'Choose paid or failed.' })
  outcome: DisbursementOutcome;

  /** Integer paise: ₹450.50 is 45050. */
  @ApiProperty({
    minimum: 1,
    maximum: MAX_DISBURSEMENT_PAISE,
    example: 4500000,
  })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_DISBURSEMENT_PAISE, { message: 'The amount is too large.' })
  amountPaise: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_DISBURSEMENT_REASON,
    description:
      "The bank's reason; required when the outcome is failed, refused otherwise.",
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the reason as text.' })
  @MaxLength(MAX_DISBURSEMENT_REASON)
  reason?: string | null;
}
