import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** Aadhaar: 12 digits, the first 2 to 9. */
export const AADHAAR_PATTERN = /^[2-9][0-9]{11}$/;
/** PAN: five letters, four digits, one letter (upper case). */
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
/** UAN (PF portal): 12 digits (T-1180, D-440). */
export const UAN_PATTERN = /^[0-9]{12}$/;
/** ESIC insurance number: 10 digits, or the older 17 (T-1180, D-440). */
export const ESIC_NUMBER_PATTERN = /^(?:[0-9]{10}|[0-9]{17})$/;
/** Bank account number: 9 to 18 digits. */
export const BANK_ACCOUNT_PATTERN = /^[0-9]{9,18}$/;
/** IFSC: four letters, a zero, six letters or digits (upper case). */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** Trims, drops spaces and hyphens people type in groups, and maps empty text to `null` (clear). */
export const compact = ({ value }: { value: unknown }) => {
  const text = trimOrNull({ value });
  return typeof text === 'string' ? text.replace(/[\s-]/g, '') || null : text;
};
export const compactUpper = ({ value }: { value: unknown }) => {
  const text = compact({ value });
  return typeof text === 'string' ? text.toUpperCase() : text;
};

/**
 * `PATCH /employees/:id/identity` (T-407, D-096). A field left out keeps its value; `null` or empty
 * text clears it. Every field is optional, Aadhaar included. The messages never repeat the value.
 */
export class UpdateEmployeeIdentityDto {
  /** 12 digits, the first 2 to 9. Spaces are ignored. Optional. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: AADHAAR_PATTERN.source,
  })
  @IsOptional()
  @Transform(compact)
  @Matches(AADHAAR_PATTERN, {
    message: 'Enter the Aadhaar number as 12 digits, starting with 2 to 9.',
  })
  aadhaar?: string | null;

  /** Ten characters, like ABCDE1234F. Upper-cased. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: PAN_PATTERN.source,
  })
  @IsOptional()
  @Transform(compactUpper)
  @Matches(PAN_PATTERN, {
    message: 'Enter the PAN as 5 letters, 4 digits and 1 letter.',
  })
  pan?: string | null;

  /** 9 to 18 digits. Spaces are ignored. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: BANK_ACCOUNT_PATTERN.source,
  })
  @IsOptional()
  @Transform(compact)
  @Matches(BANK_ACCOUNT_PATTERN, {
    message: 'Enter the bank account number as 9 to 18 digits.',
  })
  bankAccount?: string | null;

  /** 12 digits. Spaces are ignored. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: UAN_PATTERN.source,
  })
  @IsOptional()
  @Transform(compact)
  @Matches(UAN_PATTERN, { message: 'Enter the UAN as 12 digits.' })
  uan?: string | null;

  /** 10 digits, or 17 for an older number. Spaces are ignored. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: ESIC_NUMBER_PATTERN.source,
  })
  @IsOptional()
  @Transform(compact)
  @Matches(ESIC_NUMBER_PATTERN, {
    message: 'Enter the ESIC number as 10 digits, or 17 for an older number.',
  })
  esicNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the bank name as text.' })
  @MaxLength(80, { message: 'The bank name must be 80 characters or fewer.' })
  bankName?: string | null;

  /** Eleven characters, like HDFC0001234. Upper-cased. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: IFSC_PATTERN.source,
  })
  @IsOptional()
  @Transform(compactUpper)
  @Matches(IFSC_PATTERN, {
    message:
      'Enter the IFSC code as 4 letters, a zero, then 6 letters or digits.',
  })
  ifsc?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the account holder name as text.' })
  @MaxLength(120, {
    message: 'The account holder name must be 120 characters or fewer.',
  })
  accountHolderName?: string | null;
}
