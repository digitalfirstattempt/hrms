import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { isGstinChecksumValid } from '@fa/shared';
import { GSTIN_PATTERN } from '../../clients/dto/create-client.dto.js';
import { trim, trimOrNull } from '../../common/text.js';

/** The IFSC of an Indian bank branch: four letters, a zero, six letters or digits. */
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** A bank account number: digits only. */
const ACCOUNT_NUMBER_PATTERN = /^\d{6,20}$/;

/** HSN/SAC: four to eight digits. */
const SAC_PATTERN = /^\d{4,8}$/;

/** A GSTIN's last character is a check character over the other 14 (D-203): a mistyped digit fails it. */
@ValidatorConstraint({ name: 'gstinChecksum' })
class GstinChecksum implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value !== 'string' || isGstinChecksumValid(value);
  }

  defaultMessage(): string {
    return 'This GSTIN does not pass the check: one of its characters is mistyped. Compare it with the GST certificate.';
  }
}

/**
 * `PUT /company-settings`: First Attempt's own GSTIN and state (both required) and the statutory values
 * printed on every invoice (T-518, D-098). A statutory field left out stays as it is; one sent empty or
 * null is cleared. A raise refuses while the legal name, address, bank details or HSN/SAC are missing.
 */
export class UpdateCompanySettingsDto {
  @ApiProperty({ example: '27AAPFU0939F1ZV' })
  @Transform(({ value }: { value: unknown }) => {
    const text = trim({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsString({ message: "Enter First Attempt's GSTIN." })
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  @Validate(GstinChecksum)
  gstin: string;

  @ApiProperty({ example: 'Maharashtra' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Enter First Attempt's state." })
  @MaxLength(80)
  state: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Deepa Staffing Private Limited',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  legalName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '12 Test Road, Pune, Maharashtra 411001',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Deepa Staffing Private Limited',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bankHolder?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Test Bank' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  bankName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune Main' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  bankBranch?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '000123456789',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @Matches(ACCOUNT_NUMBER_PATTERN, {
    message: 'Enter the account number as 6 to 20 digits.',
  })
  @MaxLength(20)
  bankAccountNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'TEST0000001' })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  @IsString()
  @Matches(IFSC_PATTERN, {
    message: 'Enter a valid IFSC, such as HDFC0001234.',
  })
  @MaxLength(11)
  bankIfsc?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '998512' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @Matches(SAC_PATTERN, {
    message: 'Enter the HSN/SAC code as 4 to 8 digits.',
  })
  @MaxLength(8)
  sacCode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Payment within 30 days.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  terms?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Deepa' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  signatoryName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Director' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  signatoryTitle?: string | null;
}
