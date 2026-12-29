import {
  OFFER_LETTER_BODY_MAX,
  OFFER_LETTER_DESIGNATION_MAX,
  MAX_PAYOUT_PAISE,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';
import { unknownPlaceholders } from '../offer-letter-text.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

@ValidatorConstraint({ name: 'knownOfferLetterPlaceholders' })
class KnownPlaceholders implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value !== 'string' || unknownPlaceholders(value).length === 0;
  }

  defaultMessage(args: ValidationArguments): string {
    const names = unknownPlaceholders(String(args.value)).map(
      (n) => `{{${n}}}`,
    );
    return `The letter names ${names.join(', ')}, which ${names.length === 1 ? 'is' : 'are'} not a placeholder the letter can fill.`;
  }
}

/** `POST /offer-letters`: the first version of a letter, or the next one when it is edited (T-785, D-120). */
export class CreateOfferLetterDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;

  /** `YYYY-MM-DD`, India date, today or later. */
  @ApiProperty({ example: '2026-11-03' })
  @Matches(DAY, { message: 'Enter the joining date as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Enter a real joining date.' })
  joiningDate: string;

  @ApiProperty({
    example: 'Senior analyst',
    maxLength: OFFER_LETTER_DESIGNATION_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the designation.' })
  @MaxLength(OFFER_LETTER_DESIGNATION_MAX, {
    message: `Keep the designation to ${OFFER_LETTER_DESIGNATION_MAX} characters or fewer.`,
  })
  designation: string;

  /** The offered annual CTC in integer paise. */
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: MAX_PAYOUT_PAISE,
    example: 60000000,
  })
  @IsInt({ message: 'Enter the CTC in whole paise.' })
  @Min(1, { message: 'The CTC must be more than 0.' })
  @Max(MAX_PAYOUT_PAISE, { message: 'The CTC is too large.' })
  annualCtcPaise: number;

  /**
   * The letter's text, with `{{candidateName}}`, `{{designation}}`, `{{clientName}}`, `{{joiningDate}}`
   * and `{{ctc}}` filled in when it is shown or printed, and `{{agencyName}}` when it is saved. Left out or empty = the standard text.
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: OFFER_LETTER_BODY_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(OFFER_LETTER_BODY_MAX, {
    message: `Keep the letter to ${OFFER_LETTER_BODY_MAX} characters or fewer.`,
  })
  @Validate(KnownPlaceholders)
  body?: string | null;
}
