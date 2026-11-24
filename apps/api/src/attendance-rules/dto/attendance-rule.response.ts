import {
  EMPLOYEE_TYPES,
  POLICY_SCOPE_KINDS,
  type EmployeeType,
  type Page,
  type PolicyScopeKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PolicyScopePerson } from '../../common/policy-scope.js';

/** One rule set of a department, employee group or employee (T-2149, D-2149). A null value is not set by this scope. */
export class AttendanceRuleResponse {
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

  @ApiProperty({ type: Number, nullable: true })
  activeHoursTargetMinutes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  lunchAllowanceMinutes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  teaAllowanceMinutes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  lateGraceMinutes: number | null;

  /** A worked day under this many minutes is a half day; 0 = half the shift (T-2190). */
  @ApiProperty({ type: Number, nullable: true })
  halfDayThresholdMinutes: number | null;

  /** Minutes of no activity before Idle and the web auto break (T-2331). */
  @ApiProperty({ type: Number, nullable: true })
  idleMinutes: number | null;

  /** Worked minutes in a day before overtime counts; null = the payroll policy decides (T-2331). */
  @ApiProperty({ type: Number, nullable: true })
  overtimeStandardMinutes: number | null;

  /** Overtime pay in basis points of the hourly rate; null = the payroll policy decides (T-2331). */
  @ApiProperty({ type: Number, nullable: true })
  overtimeMultiplierBp: number | null;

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

export class AttendanceRulePage implements Page<AttendanceRuleResponse> {
  @ApiProperty({ type: [AttendanceRuleResponse] })
  items: AttendanceRuleResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One resolved value and the scope it came from (AGENCY = the agency setting). */
export class ResolvedRuleValue {
  @ApiProperty()
  value: number;

  @ApiProperty({ enum: POLICY_SCOPE_KINDS })
  scopeKind: PolicyScopeKind;
}

/** `GET /attendance-rules/effective`: the rules one person works under now. */
export class EffectiveAttendanceRulesResponse {
  @ApiProperty({ type: PolicyScopePerson })
  person: PolicyScopePerson;

  @ApiProperty({ type: ResolvedRuleValue })
  activeHoursTargetMinutes: ResolvedRuleValue;

  @ApiProperty({ type: ResolvedRuleValue })
  lunchAllowanceMinutes: ResolvedRuleValue;

  @ApiProperty({ type: ResolvedRuleValue })
  teaAllowanceMinutes: ResolvedRuleValue;

  @ApiProperty({ type: ResolvedRuleValue })
  lateGraceMinutes: ResolvedRuleValue;

  @ApiProperty({ type: ResolvedRuleValue })
  halfDayThresholdMinutes: ResolvedRuleValue;

  @ApiProperty({ type: ResolvedRuleValue })
  idleMinutes: ResolvedRuleValue;

  /** Null: no scope sets it, so the payroll cycle policy (then the payroll default) decides (T-2331). */
  @ApiProperty({ type: Number, nullable: true })
  overtimeStandardMinutes: number | null;

  @ApiProperty({ type: Number, nullable: true })
  overtimeMultiplierBp: number | null;
}
