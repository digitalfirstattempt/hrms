import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PickType } from '@nestjs/swagger';
import { type CustomFieldValue } from '@fa/shared';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CreateCandidateDto,
  MAX_EXPERIENCE_MONTHS,
  MAX_NOTICE_PERIOD_DAYS,
} from '../../candidates/dto/create-candidate.dto.js';
import { trim } from '../../common/text.js';

/** Largest value of a Prisma `Int` column (₹2.14 crore in paise). */
const INT_MAX = 2_147_483_647;

/**
 * A candidate a vendor submits through the portal (T-701, D-040): the fields of the portal form.
 * The vendor, the owner and the stage are never sent; they come from the vendor session. The
 * resume goes in a second request (`PUT /vendor-portal/submissions/:id/resume`), and a third,
 * `POST /vendor-portal/submissions/:id/submit`, puts the candidate forward for a requirement once the
 * quality gates pass (T-881, D-180).
 */
export class SubmitCandidateDto extends PickType(CreateCandidateDto, [
  'name',
  'phone',
  'email',
  'expectedCtcPaise',
  // Optional profile the partner sheet shows: qualification, industry, current company (T-2502, D-22502).
  'education',
  'sector',
  'currentCompany',
] as const) {
  @ApiProperty({ example: 'Pune' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the current location.' })
  @MaxLength(80)
  currentLocation: string;

  /** Total experience in whole months. */
  @ApiProperty({ minimum: 0, maximum: MAX_EXPERIENCE_MONTHS })
  @IsInt({ message: 'Enter the experience in whole months.' })
  @Min(0, { message: 'Experience cannot be negative.' })
  @Max(MAX_EXPERIENCE_MONTHS, {
    message: `Experience can be at most ${MAX_EXPERIENCE_MONTHS} months.`,
  })
  experienceMonths: number;

  /** Annual CTC in paise (₹1 = 100). */
  @ApiProperty({ minimum: 0, maximum: INT_MAX })
  @IsInt({ message: 'Enter the current CTC in whole paise.' })
  @Min(0, { message: 'The current CTC cannot be negative.' })
  @Max(INT_MAX, { message: 'The current CTC is too large.' })
  currentCtcPaise: number;

  /** 0 = can join at once. */
  @ApiProperty({ minimum: 0, maximum: MAX_NOTICE_PERIOD_DAYS })
  @IsInt({ message: 'Enter the notice period in whole days.' })
  @Min(0, { message: 'The notice period cannot be negative.' })
  @Max(MAX_NOTICE_PERIOD_DAYS, {
    message: `The notice period can be at most ${MAX_NOTICE_PERIOD_DAYS} days.`,
  })
  noticePeriodDays: number;

  /**
   * Answers to the agency's own questions (`GET /vendor-portal/submissions/form`, T-2511), field id to value; blank or left
   * out is no answer. Any other id, or a value that does not fit, is a 400 naming `customFields.<id>`.
   */
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
      nullable: true,
    },
  })
  @IsOptional()
  @IsObject({ message: 'Custom fields must be an object.' })
  customFields?: Record<string, CustomFieldValue | null> | null;

  /** Must be `true`: the candidate agreed to be represented by the agency. The time is recorded. */
  @ApiProperty({ type: Boolean, example: true })
  @Equals(true, {
    message:
      'Confirm that the candidate agreed to be represented by your agency.',
  })
  consent: true;
}
