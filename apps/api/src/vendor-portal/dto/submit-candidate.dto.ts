import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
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
 * optional `requirementId` (T-708, D-090) links the candidate to one of the vendor's assigned
 * requirements. The resume goes in a second request (`PUT /vendor-portal/submissions/:id/resume`).
 */
export class SubmitCandidateDto extends PickType(CreateCandidateDto, [
  'name',
  'phone',
  'email',
  'expectedCtcPaise',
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

  /** Must be `true`: the candidate agreed to be represented by the agency. The time is recorded. */
  @ApiProperty({ type: Boolean, example: true })
  @Equals(true, {
    message:
      'Confirm that the candidate agreed to be represented by your agency.',
  })
  consent: true;

  /**
   * One of the requirements assigned to this vendor (`GET /vendor-portal/requirements`). The
   * candidate then enters that requirement's pipeline for staff. One that is not assigned to the
   * vendor, is closed, on hold, archived or unknown is the same 400.
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose one of your assigned requirements.' })
  requirementId?: string;
}
