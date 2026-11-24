import {
  ATTENDANCE_OVERTIME_LIMITS,
  ATTENDANCE_RULE_LIMITS,
  PAYROLL_CYCLE_REASON_MAX,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PolicyScopeDto } from '../../common/policy-scope.js';
import { trim } from '../../common/text.js';

const L = ATTENDANCE_RULE_LIMITS;
const O = ATTENDANCE_OVERTIME_LIMITS;

/**
 * `POST /attendance-rules` (T-2149, D-2149). Owner only. Sets the rules of one department, employee group or employee;
 * a value left out (or null) is not set here and falls to the next scope, then to the agency setting. Replaces the scope's
 * live rule set, which is archived with it.
 */
export class CreateAttendanceRuleDto extends PolicyScopeDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.activeHoursTargetMinutes.min,
    maximum: L.activeHoursTargetMinutes.max,
    description: 'Daily active-hours target in minutes; 0 turns it off.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The target must be a whole number of minutes.' })
  @Min(L.activeHoursTargetMinutes.min, {
    message: 'The target cannot be below 0 minutes.',
  })
  @Max(L.activeHoursTargetMinutes.max, {
    message: `The target is at most ${L.activeHoursTargetMinutes.max} minutes.`,
  })
  activeHoursTargetMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.lunchAllowanceMinutes.min,
    maximum: L.lunchAllowanceMinutes.max,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The lunch allowance must be a whole number of minutes.' })
  @Min(L.lunchAllowanceMinutes.min, {
    message: 'The lunch allowance cannot be below 0 minutes.',
  })
  @Max(L.lunchAllowanceMinutes.max, {
    message: `The lunch allowance is at most ${L.lunchAllowanceMinutes.max} minutes.`,
  })
  lunchAllowanceMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.teaAllowanceMinutes.min,
    maximum: L.teaAllowanceMinutes.max,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The tea allowance must be a whole number of minutes.' })
  @Min(L.teaAllowanceMinutes.min, {
    message: 'The tea allowance cannot be below 0 minutes.',
  })
  @Max(L.teaAllowanceMinutes.max, {
    message: `The tea allowance is at most ${L.teaAllowanceMinutes.max} minutes.`,
  })
  teaAllowanceMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.lateGraceMinutes.min,
    maximum: L.lateGraceMinutes.max,
    description:
      'Minutes after the shift start a check-in still counts as on time.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The late grace must be a whole number of minutes.' })
  @Min(L.lateGraceMinutes.min, {
    message: 'The late grace cannot be below 0 minutes.',
  })
  @Max(L.lateGraceMinutes.max, {
    message: `The late grace is at most ${L.lateGraceMinutes.max} minutes.`,
  })
  lateGraceMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.halfDayThresholdMinutes.min,
    maximum: L.halfDayThresholdMinutes.max,
    description:
      'A checked-out day with fewer worked minutes counts as a half day (T-2190); 0 = half the shift.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({
    message: 'The half-day threshold must be a whole number of minutes.',
  })
  @Min(L.halfDayThresholdMinutes.min, {
    message: 'The half-day threshold cannot be below 0 minutes.',
  })
  @Max(L.halfDayThresholdMinutes.max, {
    message: `The half-day threshold is at most ${L.halfDayThresholdMinutes.max} minutes.`,
  })
  halfDayThresholdMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: L.idleMinutes.min,
    maximum: L.idleMinutes.max,
    description:
      'Minutes of no activity before the person shows as Idle and the web app starts an automatic break (T-2331).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The inactivity threshold must be a whole number.' })
  @Min(L.idleMinutes.min, {
    message: `The inactivity threshold cannot be below ${L.idleMinutes.min}.`,
  })
  @Max(L.idleMinutes.max, {
    message: `The inactivity threshold is at most ${L.idleMinutes.max}.`,
  })
  idleMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: O.overtimeStandardMinutes.min,
    maximum: O.overtimeStandardMinutes.max,
    description:
      'Worked minutes in a day before overtime counts (T-2331); overrides the payroll policy.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The overtime start must be a whole number.' })
  @Min(O.overtimeStandardMinutes.min, {
    message: `The overtime start cannot be below ${O.overtimeStandardMinutes.min}.`,
  })
  @Max(O.overtimeStandardMinutes.max, {
    message: `The overtime start is at most ${O.overtimeStandardMinutes.max}.`,
  })
  overtimeStandardMinutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: O.overtimeMultiplierBp.min,
    maximum: O.overtimeMultiplierBp.max,
    description:
      'Overtime pay in basis points of the hourly rate (T-2331): 15000 pays 1.5 times; overrides the payroll policy.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The overtime multiplier must be a whole number.' })
  @Min(O.overtimeMultiplierBp.min, {
    message: `The overtime multiplier cannot be below ${O.overtimeMultiplierBp.min}.`,
  })
  @Max(O.overtimeMultiplierBp.max, {
    message: `The overtime multiplier is at most ${O.overtimeMultiplierBp.max}.`,
  })
  overtimeMultiplierBp?: number | null;

  @ApiProperty({ maxLength: PAYROLL_CYCLE_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Say why the rules change.' })
  @IsNotEmpty({ message: 'Say why the rules change.' })
  @MaxLength(PAYROLL_CYCLE_REASON_MAX, {
    message: `Keep the reason under ${PAYROLL_CYCLE_REASON_MAX} characters.`,
  })
  reason: string;
}
