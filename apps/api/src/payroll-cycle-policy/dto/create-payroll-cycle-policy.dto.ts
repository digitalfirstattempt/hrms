import {
  PAYROLL_CYCLE_REASON_MAX,
  PAYROLL_CYCLE_START_DAY_MAX,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /payroll-cycle-policies` (T-1636, D-1161). Owner only. Adds a dated version; nothing is edited. */
export class CreatePayrollCyclePolicyDto {
  @ApiProperty({
    example: '2026-12-01',
    description: 'First day the rules apply (YYYY-MM-DD, today or later).',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the effective date as YYYY-MM-DD.',
  })
  effectiveFrom: string;

  @ApiProperty({
    minimum: 1,
    maximum: PAYROLL_CYCLE_START_DAY_MAX,
    description:
      'The day of the month a cycle starts; 1 is the calendar month.',
  })
  @Type(() => Number)
  @IsInt({ message: 'The cycle start day must be a whole number.' })
  @Min(1, { message: 'The cycle start day is 1 or more.' })
  @Max(PAYROLL_CYCLE_START_DAY_MAX, {
    message: `The cycle start day is at most ${PAYROLL_CYCLE_START_DAY_MAX}.`,
  })
  cycleStartDay: number;

  @ApiProperty({ maxLength: PAYROLL_CYCLE_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Say why the rules change.' })
  @IsNotEmpty({ message: 'Say why the rules change.' })
  @MaxLength(PAYROLL_CYCLE_REASON_MAX, {
    message: `Keep the reason under ${PAYROLL_CYCLE_REASON_MAX} characters.`,
  })
  reason: string;
}
