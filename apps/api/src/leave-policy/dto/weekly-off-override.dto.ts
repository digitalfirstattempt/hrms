import {
  EMPLOYEE_TYPES,
  PAYROLL_CYCLE_REASON_MAX,
  POLICY_SCOPE_KINDS,
  type EmployeeType,
  type Page,
  type PolicyScopeKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import {
  PolicyScopeDto,
  PolicyScopePerson,
} from '../../common/policy-scope.js';
import { trim } from '../../common/text.js';

const MESSAGE = 'Choose days of the week, Sunday to Saturday.';

/**
 * `POST /leave-policy/weekly-off-overrides` (T-2331a, D-22331a). Owner only. Sets the weekly offs of one department, employee
 * group or employee; they replace the agency's days whole for the people the scope reaches. Replaces the scope's live days.
 */
export class CreateWeeklyOffOverrideDto extends PolicyScopeDto {
  @ApiProperty({
    type: [Number],
    minimum: 0,
    maximum: 6,
    example: [5],
    description: '0 = Sunday to 6 = Saturday; empty = no weekly off.',
  })
  @IsArray({ message: MESSAGE })
  @ArrayMaxSize(6, {
    message: 'At least one day of the week must be a working day.',
  })
  @ArrayUnique({ message: MESSAGE })
  @IsInt({ each: true, message: MESSAGE })
  @Min(0, { each: true, message: MESSAGE })
  @Max(6, { each: true, message: MESSAGE })
  days: number[];

  @ApiProperty({ maxLength: PAYROLL_CYCLE_REASON_MAX })
  @Transform(trim)
  @IsString({ message: 'Say why the weekly offs change.' })
  @IsNotEmpty({ message: 'Say why the weekly offs change.' })
  @MaxLength(PAYROLL_CYCLE_REASON_MAX, {
    message: `Keep the reason under ${PAYROLL_CYCLE_REASON_MAX} characters.`,
  })
  reason: string;
}

/** `GET /leave-policy/weekly-off-overrides`: the ones in force, or with `archived=true` the replaced and removed ones. */
export class ListWeeklyOffOverridesQuery extends PaginationQuery {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Archived is true or false.' })
  archived?: boolean;
}

/** The weekly offs of one department, employee group or employee (T-2331a, D-22331a). */
export class WeeklyOffOverrideResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: POLICY_SCOPE_KINDS })
  scopeKind: PolicyScopeKind;

  /** The department as the Owner typed it; null for other scopes. */
  @ApiProperty({ type: String, nullable: true })
  department: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES, nullable: true })
  employeeType: EmployeeType | null;

  @ApiProperty({ type: PolicyScopePerson, nullable: true })
  person: PolicyScopePerson | null;

  /** 0 = Sunday to 6 = Saturday, in order; empty = no weekly off. */
  @ApiProperty({ type: [Number] })
  days: number[];

  @ApiProperty()
  reason: string;

  @ApiProperty()
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** When it was replaced or removed; null while in force. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  archivedByName: string | null;
}

export class WeeklyOffOverridePage implements Page<WeeklyOffOverrideResponse> {
  @ApiProperty({ type: [WeeklyOffOverrideResponse] })
  items: WeeklyOffOverrideResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
