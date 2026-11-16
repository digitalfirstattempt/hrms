import {
  MINIMUM_EXCEPTION_KINDS,
  MINIMUM_HEADCOUNT_MAX,
  MINIMUM_PAISE_MAX,
  MINIMUM_REASON_MAX,
  MONTH_PATTERN,
  type MinimumExceptionKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** The client's standing minimum (T-896, D-372). A figure left out or null means none. */
export class SetBillingMinimumDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_PAISE_MAX,
    description:
      'The least the month’s service fee may be, integer paise. Per head, markup and cost-plus only.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum monthly charge in whole paise.' })
  @Min(1, { message: 'Set the minimum monthly charge above zero.' })
  @Max(MINIMUM_PAISE_MAX, {
    message: 'That minimum monthly charge is too large.',
  })
  minMonthlyPaise?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_HEADCOUNT_MAX,
    description:
      'People billed for at least this many each month. Per head only.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the committed head count as a whole number.' })
  @Min(1, { message: 'Set the committed head count above zero.' })
  @Max(MINIMUM_HEADCOUNT_MAX, { message: 'That head count is too large.' })
  minHeadcount?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_PAISE_MAX,
    description:
      'The least a calendar quarter’s service fee may total, integer paise. The shortfall is billed once, on the invoice of the quarter’s last month. Per head, markup and cost-plus only.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the quarterly commitment in whole paise.' })
  @Min(1, { message: 'Set the quarterly commitment above zero.' })
  @Max(MINIMUM_PAISE_MAX, {
    message: 'That quarterly commitment is too large.',
  })
  minQuarterlyPaise?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_PAISE_MAX,
    description:
      'A retainer the client pays apart from the invoice, integer paise. The minimum monthly charge is billed less it; needs the minimum monthly charge.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the retainer in whole paise.' })
  @Min(1, { message: 'Set the retainer above zero.' })
  @Max(MINIMUM_PAISE_MAX, { message: 'That retainer is too large.' })
  retainerPaise?: number | null;

  @ApiPropertyOptional({
    type: String,
    example: '2026-12',
    description:
      'The month these figures start to apply (YYYY-MM). Left out = no start month: they apply to every month before the first dated step.',
  })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  effectiveFrom?: string;
}

/** One month's exception (T-896, D-373): WAIVED clears the minimum, OVERRIDE replaces the figures it names. */
export class AddMinimumExceptionDto {
  @ApiProperty({ type: String, example: '2026-10' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiProperty({ enum: MINIMUM_EXCEPTION_KINDS })
  @IsIn(MINIMUM_EXCEPTION_KINDS, {
    message: 'Choose waive or different figures.',
  })
  kind: MinimumExceptionKind;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_PAISE_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the minimum monthly charge in whole paise.' })
  @Min(1, { message: 'Set the minimum monthly charge above zero.' })
  @Max(MINIMUM_PAISE_MAX, {
    message: 'That minimum monthly charge is too large.',
  })
  minMonthlyPaise?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: MINIMUM_HEADCOUNT_MAX,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the committed head count as a whole number.' })
  @Min(1, { message: 'Set the committed head count above zero.' })
  @Max(MINIMUM_HEADCOUNT_MAX, { message: 'That head count is too large.' })
  minHeadcount?: number | null;

  @ApiProperty({ maxLength: MINIMUM_REASON_MAX })
  @Transform(trim)
  @IsNotEmpty({ message: 'Say why.' })
  @MaxLength(MINIMUM_REASON_MAX, {
    message: `Keep the reason within ${MINIMUM_REASON_MAX} characters.`,
  })
  reason: string;
}

export class CancelMinimumExceptionDto {
  @ApiProperty({ maxLength: MINIMUM_REASON_MAX })
  @Transform(trim)
  @IsNotEmpty({ message: 'Say why.' })
  @MaxLength(MINIMUM_REASON_MAX, {
    message: `Keep the reason within ${MINIMUM_REASON_MAX} characters.`,
  })
  reason: string;
}
