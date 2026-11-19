import {
  EMPLOYEE_TYPES,
  POLICY_SCOPE_KINDS,
  type EmployeeType,
  type Page,
  type PolicyScopeKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PolicyScopePerson } from '../../common/policy-scope.js';

/** One dated version of the payroll cycle rules (T-1636, D-1161). */
export class PayrollCyclePolicyResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  version: number;

  /** Who the version applies to (T-2149, D-2149). */
  @ApiProperty({ enum: POLICY_SCOPE_KINDS })
  scopeKind: PolicyScopeKind;

  /** The department as the Owner typed it; null for other scopes. */
  @ApiProperty({ type: String, nullable: true })
  department: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES, nullable: true })
  employeeType: EmployeeType | null;

  @ApiProperty({ type: PolicyScopePerson, nullable: true })
  person: PolicyScopePerson | null;

  @ApiProperty({ example: '2026-12-01' })
  effectiveFrom: string;

  @ApiProperty()
  cycleStartDay: number;

  /** Overtime pay in basis points of the hourly rate (T-1911); null = overtime is not paid. */
  @ApiProperty({ type: Number, nullable: true })
  overtimeMultiplierBp: number | null;

  /** Minutes of a worked day that are normal time (T-1911). */
  @ApiProperty()
  overtimeStandardMinutes: number;

  /** Whether approved unpaid leave takes pay off (T-1911). */
  @ApiProperty()
  unpaidLeaveDeducts: boolean;

  @ApiProperty()
  reason: string;

  @ApiProperty()
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** True for the version in force today for its scope. */
  @ApiProperty()
  inForce: boolean;
}

export class PayrollCyclePolicyPage implements Page<PayrollCyclePolicyResponse> {
  @ApiProperty({ type: [PayrollCyclePolicyResponse] })
  items: PayrollCyclePolicyResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The rules a month's payroll cycle runs with, from the version in force on its first day. */
export class PayrollCycleForMonthResponse {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty()
  cycleStartDay: number;

  /** The overtime and leave rules of the same version (T-1911); the defaults when no version applies. */
  @ApiProperty({ type: Number, nullable: true })
  overtimeMultiplierBp: number | null;

  @ApiProperty()
  overtimeStandardMinutes: number;

  @ApiProperty()
  unpaidLeaveDeducts: boolean;

  @ApiProperty({ example: '2026-10-26' })
  first: string;

  @ApiProperty({ example: '2026-11-25' })
  last: string;

  /** The version number that applies; null when none is set (the calendar month). */
  @ApiProperty({ type: Number, nullable: true })
  version: number | null;

  /** The scope of that version (T-2149); AGENCY also when no version applies. */
  @ApiProperty({ enum: POLICY_SCOPE_KINDS })
  scopeKind: PolicyScopeKind;
}
