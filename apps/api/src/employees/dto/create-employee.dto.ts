import {
  EMPLOYEE_TYPES,
  PAYMENT_FREQUENCIES,
  ROLES,
  type EmployeeType,
  type PaymentFrequency,
  type Role,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';
import { SHIFT_TIME_PATTERN } from '../../auth/shift.js';
import { IsEmailAddress } from '../../common/contact-validators.js';
import { trim, trimOrNull } from '../../common/text.js';

export class CreateEmployeeDto {
  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the full name.' })
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'deepa@firstattempt.test' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmailAddress()
  @MaxLength(254)
  email: string;

  /** The first password. The employee signs in with it; only its argon2 hash is stored. */
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  password: string;

  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES, { message: 'Choose a role.' })
  role: Role;

  /** Who they report to. Required for every role except the Owner (`REPORTS_TO`). */
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a reporting manager.' })
  reportsToId?: string | null;

  /** Business date, `YYYY-MM-DD`. */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-10-09',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the joining date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real joining date as YYYY-MM-DD.' },
  )
  joiningDate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Recruitment' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  department?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Senior recruiter',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  designation?: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  @IsIn(EMPLOYEE_TYPES, { message: 'Choose full time or intern.' })
  employeeType: EmployeeType;

  @ApiProperty({ enum: PAYMENT_FREQUENCIES })
  @IsIn(PAYMENT_FREQUENCIES, { message: 'Choose a payment frequency.' })
  paymentFrequency: PaymentFrequency;

  /**
   * Shift start, `HH:MM` 24-hour, India time (T-106, D-028). Set both shift times or neither;
   * no shift means no sign-in window. An end before the start is an overnight shift.
   */
  @ApiPropertyOptional({ type: String, nullable: true, example: '10:00' })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(SHIFT_TIME_PATTERN, {
    message: 'Enter the shift start as HH:MM, for example 09:30.',
  })
  shiftStart?: string | null;

  /** Shift end, `HH:MM` 24-hour, India time. See `shiftStart`. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '18:00' })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(SHIFT_TIME_PATTERN, {
    message: 'Enter the shift end as HH:MM, for example 18:30.',
  })
  shiftEnd?: string | null;
}
