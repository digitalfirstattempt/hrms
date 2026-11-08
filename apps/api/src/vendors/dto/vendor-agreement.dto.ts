import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_PAYOUT_BASIS_POINTS,
  MAX_PAYOUT_DAYS,
  MAX_PAYOUT_PAISE,
  MAX_VENDOR_AGREEMENT_NOTE,
  VENDOR_PAYOUT_KINDS,
  type VendorPayoutKind,
} from '@fa/shared';
import { trim, trimOrNull } from '../../common/text.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `POST /vendors/:id/agreements` (T-847, D-330): one new version of the vendor's commercial agreement. The terms
 * must hold together (a percent kind has basis points and no flat amount, a flat kind the reverse); the service checks
 * that with `assertPayoutTerms` and the database CHECK holds the same rule.
 */
export class CreateVendorAgreementDto {
  /** `YYYY-MM-DD`: placements joining on or after this day are paid on these terms. */
  @ApiProperty({ example: '2026-12-01' })
  @Matches(DAY, { message: 'Enter the start day as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Enter a real start day.' })
  effectiveFrom: string;

  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS })
  @IsIn(VENDOR_PAYOUT_KINDS, {
    message: 'Choose a percent of CTC or a flat amount.',
  })
  payoutKind: VendorPayoutKind;

  /** The percentage of CTC in basis points: 833 = 8.33%. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_BASIS_POINTS,
    example: 833,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the percentage with at most two decimals.' })
  @Min(1, { message: 'The percentage must be more than 0.' })
  @Max(MAX_PAYOUT_BASIS_POINTS, {
    message: 'The percentage can be at most 100.',
  })
  payoutBasisPoints?: number | null;

  /** The flat amount in integer paise. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
    example: 500000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the flat amount in whole paise.' })
  @Min(1, { message: 'The flat amount must be more than 0.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The flat amount is too large.' })
  payoutFlatPaise?: number | null;

  /** Days after the joining date that the payout falls due. */
  @ApiProperty({
    type: 'integer',
    minimum: 0,
    maximum: MAX_PAYOUT_DAYS,
    example: 30,
  })
  @IsInt({ message: 'Enter the payout days as a whole number.' })
  @Min(0, { message: 'The payout days cannot be negative.' })
  @Max(MAX_PAYOUT_DAYS, {
    message: `The payout days can be at most ${MAX_PAYOUT_DAYS}.`,
  })
  payoutDays: number;

  /** Replacement period in days after joining; left out or `null` means none agreed under this version. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: MAX_PAYOUT_DAYS,
    example: 90,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the replacement period in whole days.' })
  @Min(0, { message: 'The replacement period cannot be negative.' })
  @Max(MAX_PAYOUT_DAYS, {
    message: `The replacement period can be at most ${MAX_PAYOUT_DAYS} days.`,
  })
  replacementDays?: number | null;

  /** Payout condition: wait for the client invoice to be paid. Left out means yes (the usual rule). */
  @ApiPropertyOptional({ type: Boolean, default: true })
  @IsOptional()
  @IsBoolean({ message: 'Say whether the client invoice must be paid first.' })
  requireClientPaid?: boolean;

  /** Payout condition: days the person must stay in the seat after joining; left out or `null` means no minimum. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: MAX_PAYOUT_DAYS,
    example: 30,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum days in seat as a whole number.' })
  @Min(0, { message: 'The minimum days in seat cannot be negative.' })
  @Max(MAX_PAYOUT_DAYS, {
    message: `The minimum days in seat can be at most ${MAX_PAYOUT_DAYS}.`,
  })
  minSeatDays?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_VENDOR_AGREEMENT_NOTE,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_VENDOR_AGREEMENT_NOTE, {
    message: `The note can be at most ${MAX_VENDOR_AGREEMENT_NOTE} characters.`,
  })
  note?: string | null;
}

/** `POST /vendors/:id/agreements/:agreementId/void`: why the version is withdrawn. Kept in the audit log. */
export class VoidVendorAgreementDto {
  @ApiProperty({ maxLength: MAX_VENDOR_AGREEMENT_NOTE })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason.' })
  @MaxLength(MAX_VENDOR_AGREEMENT_NOTE, {
    message: `The reason can be at most ${MAX_VENDOR_AGREEMENT_NOTE} characters.`,
  })
  reason: string;
}
