import {
  OVERTIME_MULTIPLIER_MAX_BP,
  OVERTIME_MULTIPLIER_MIN_BP,
  OVERTIME_STANDARD_MINUTES_DEFAULT,
  OVERTIME_STANDARD_MINUTES_MAX,
  OVERTIME_STANDARD_MINUTES_MIN,
  PAYROLL_CYCLE_REASON_MAX,
  PAYROLL_CYCLE_START_DAY_MAX,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PolicyScopeDto } from '../../common/policy-scope.js';
import { trim } from '../../common/text.js';

/**
 * `POST /payroll-cycle-policies` (T-1636, D-1161). Owner only. Adds a dated version; nothing is edited. The scope fields
 * (T-2149, D-2149) make it a version for one department, employee group or employee; left out, it is the agency's.
 */
export class CreatePayrollCyclePolicyDto extends PolicyScopeDto {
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

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: OVERTIME_MULTIPLIER_MIN_BP,
    maximum: OVERTIME_MULTIPLIER_MAX_BP,
    description:
      'Overtime pay in basis points of the normal hourly rate (T-1911): 15000 pays 1.5 times. Leave it out or send null to not pay overtime.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({
    message: 'The overtime multiplier must be a whole number of basis points.',
  })
  @Min(OVERTIME_MULTIPLIER_MIN_BP, {
    message: `Overtime pays at least ${OVERTIME_MULTIPLIER_MIN_BP} basis points (1 times).`,
  })
  @Max(OVERTIME_MULTIPLIER_MAX_BP, {
    message: `Overtime pays at most ${OVERTIME_MULTIPLIER_MAX_BP} basis points (3 times).`,
  })
  overtimeMultiplierBp?: number | null;

  @ApiPropertyOptional({
    minimum: OVERTIME_STANDARD_MINUTES_MIN,
    maximum: OVERTIME_STANDARD_MINUTES_MAX,
    default: OVERTIME_STANDARD_MINUTES_DEFAULT,
    description:
      'Minutes of a worked day that are normal time; the rest is overtime.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The standard day must be a whole number of minutes.' })
  @Min(OVERTIME_STANDARD_MINUTES_MIN, {
    message: `The standard day is at least ${OVERTIME_STANDARD_MINUTES_MIN} minutes.`,
  })
  @Max(OVERTIME_STANDARD_MINUTES_MAX, {
    message: `The standard day is at most ${OVERTIME_STANDARD_MINUTES_MAX} minutes.`,
  })
  overtimeStandardMinutes?: number;

  @ApiPropertyOptional({
    default: true,
    description:
      'Whether approved unpaid leave takes pay off. False keeps the leave on the payslip but takes nothing off.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Choose whether unpaid leave takes pay off.' })
  unpaidLeaveDeducts?: boolean;

  @ApiProperty({ maxLength: PAYROLL_CYCLE_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Say why the rules change.' })
  @IsNotEmpty({ message: 'Say why the rules change.' })
  @MaxLength(PAYROLL_CYCLE_REASON_MAX, {
    message: `Keep the reason under ${PAYROLL_CYCLE_REASON_MAX} characters.`,
  })
  reason: string;
}
