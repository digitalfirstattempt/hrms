import {
  AGREEMENT_FEE_MODELS,
  AGREEMENT_SERVICE_TYPES,
  STAFFING_FEE_BASES,
  type AgreementFeeModel,
  type AgreementServiceType,
  type StaffingFeeBase,
  CLIENT_AGREEMENT_HEADCOUNT_MAX,
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUSES,
  CLIENT_AGREEMENT_TITLE_MAX,
  type ClientAgreementKind,
  type ClientAgreementStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsString,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { OptionalDay } from '../../common/optional-day.js';
import { trim } from '../../common/text.js';

export class CreateClientAgreementDto {
  @ApiProperty({ enum: CLIENT_AGREEMENT_KINDS })
  @IsIn(CLIENT_AGREEMENT_KINDS, { message: 'Choose MSA or addendum.' })
  kind: ClientAgreementKind;

  @ApiProperty({ example: 'Master services agreement 2026' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the agreement title.' })
  @MaxLength(CLIENT_AGREEMENT_TITLE_MAX)
  title: string;

  @ApiPropertyOptional({ enum: CLIENT_AGREEMENT_STATUSES, default: 'DRAFT' })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsIn(CLIENT_AGREEMENT_STATUSES, { message: 'Choose a valid status.' })
  status?: ClientAgreementStatus;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', example: '2026-04-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the effective date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real effective date as YYYY-MM-DD.' },
  )
  effectiveOn: string;

  /** `YYYY-MM-DD`, never before `effectiveOn`; `null` or missing means no expiry. */
  @OptionalDay('expiry date', '2027-03-31')
  expiresOn?: string | null;

  /** People the agreement commits to keeping deployed (T-1093, D-1112); `null` or missing means no commitment. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: CLIENT_AGREEMENT_HEADCOUNT_MAX,
    example: 25,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the committed headcount as a whole number.' })
  @Min(1, { message: 'The committed headcount must be at least 1.' })
  @Max(CLIENT_AGREEMENT_HEADCOUNT_MAX, {
    message: 'The committed headcount is too large.',
  })
  committedHeadcount?: number | null;

  /** The one service this contract covers (T-1913, D-1913); `null` or missing = not set. */
  @ApiPropertyOptional({
    enum: AGREEMENT_SERVICE_TYPES,
    nullable: true,
  })
  @IsOptional()
  @IsIn(AGREEMENT_SERVICE_TYPES, {
    message: 'Choose recruitment or payroll staffing.',
  })
  serviceType?: AgreementServiceType | null;

  /** Contract-level fee model (T-1913); slabs and instalments stay on the client. `null` clears the fee terms. */
  @ApiPropertyOptional({ enum: AGREEMENT_FEE_MODELS, nullable: true })
  @IsOptional()
  @IsIn(AGREEMENT_FEE_MODELS, { message: 'Choose a fee model.' })
  commercialModel?: AgreementFeeModel | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: 2147483647 })
  @IsOptional()
  @IsInt({ message: 'Enter the fee in whole paise.' })
  @Min(1, { message: 'Set a fee amount above zero.' })
  @Max(2147483647, { message: 'That fee is too large.' })
  feePaise?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 10000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the percentage in basis points.' })
  @Min(1, { message: 'The percentage must be above zero.' })
  @Max(10000, { message: 'The percentage cannot pass 100%.' })
  feeBasisPoints?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: 2147483647 })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum fee in whole paise.' })
  @Min(1, { message: 'Set the minimum fee above zero.' })
  @Max(2147483647, { message: 'That minimum fee is too large.' })
  minFeePaise?: number | null;

  @ApiPropertyOptional({ enum: STAFFING_FEE_BASES, nullable: true })
  @IsOptional()
  @IsIn(STAFFING_FEE_BASES, {
    message: 'Choose what the percentage is taken of.',
  })
  feeBase?: StaffingFeeBase | null;
}
