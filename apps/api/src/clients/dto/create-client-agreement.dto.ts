import {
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
}
