import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  VENDOR_IDENTITY_SECRET_FIELDS,
  type VendorIdentitySecretField,
} from '@fa/shared';
import {
  AADHAAR_PATTERN,
  BANK_ACCOUNT_PATTERN,
  compact,
  compactUpper,
  IFSC_PATTERN,
  PAN_PATTERN,
} from '../../employees/dto/update-employee-identity.dto.js';
import { trimOrNull } from '../../common/text.js';

/**
 * `PATCH /vendors/:id/identity` (T-846, D-294). A field left out keeps its value; `null` or empty text clears it.
 * Formats are the employee ones (D-096). The messages never repeat the value.
 */
export class UpdateVendorIdentityDto {
  /** A freelancer's own Aadhaar, or the agency's authorized person's. 12 digits, the first 2 to 9. */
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

  /** A freelancer's own PAN, or the authorized person's. */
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

  /** The agency's own PAN. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    pattern: PAN_PATTERN.source,
  })
  @IsOptional()
  @Transform(compactUpper)
  @Matches(PAN_PATTERN, {
    message: 'Enter the company PAN as 5 letters, 4 digits and 1 letter.',
  })
  companyPan?: string | null;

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

  /** The agency's authorized person. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the authorized person as text.' })
  @MaxLength(120, {
    message: 'The authorized person must be 120 characters or fewer.',
  })
  authorizedPersonName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the bank name as text.' })
  @MaxLength(80, { message: 'The bank name must be 80 characters or fewer.' })
  bankName?: string | null;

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

/** `POST /vendors/:id/identity/reveal` (T-846, D-294): which one secret value to show. */
export class RevealVendorIdentityDto {
  @ApiProperty({ enum: VENDOR_IDENTITY_SECRET_FIELDS })
  @IsIn(VENDOR_IDENTITY_SECRET_FIELDS, {
    message: 'Choose Aadhaar, PAN, company PAN or bank account.',
  })
  field: VendorIdentitySecretField;
}
