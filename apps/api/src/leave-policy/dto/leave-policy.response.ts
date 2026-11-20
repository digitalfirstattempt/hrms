import {
  EMPLOYEE_TYPES,
  LEAVE_POLICY_ACTIONS,
  LEAVE_POLICY_SUBJECTS,
  type EmployeeType,
  type LeavePolicyAction,
  type LeavePolicySubject,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

export class LeaveTypeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  paid: boolean;

  /** Days per India calendar year; null = no cap. Always null on an unpaid type. */
  @ApiProperty({ type: Number, nullable: true })
  yearlyAllowanceDays: number | null;

  /** Most unused days of last year that add to this year's allowance; 0 = none (T-762, D-087). */
  @ApiProperty()
  carryForwardDays: number;

  /** A person who joined this year gets the allowance by the months left (T-762, D-087). */
  @ApiProperty()
  prorateFirstYear: boolean;

  /** Only these employee types may ask for it; empty = every type (T-762, D-087). */
  @ApiProperty({ enum: EMPLOYEE_TYPES, isArray: true })
  appliesToEmployeeTypes: EmployeeType[];

  /** The comp-off type: its allowance is the comp-off credits earned for work on holidays (T-2190, D-22190). */
  @ApiProperty()
  compOff: boolean;

  /** Off = retired: old requests keep it, new ones can't pick it. */
  @ApiProperty()
  active: boolean;
}

export class LeaveTypePage implements Page<LeaveTypeResponse> {
  @ApiProperty({ type: [LeaveTypeResponse] })
  items: LeaveTypeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class HolidayResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  date: string;

  @ApiProperty()
  name: string;

  /** The departments it is for, as typed; empty = everyone (T-2190, D-22190). */
  @ApiProperty({ type: [String] })
  departments: string[];
}

export class HolidayPage implements Page<HolidayResponse> {
  @ApiProperty({ type: [HolidayResponse] })
  items: HolidayResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class WeeklyOffsResponse {
  /** 0 = Sunday to 6 = Saturday, ascending. Sunday until the Owner sets it. */
  @ApiProperty({ type: [Number] })
  days: number[];

  /** Null while it has never been set. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  updatedBy: PersonSummary | null;
}

/**
 * One row of the leave policy's change log, newest first (T-762, D-087): who added, changed or
 * removed a leave type, a holiday or the weekly offs, and when.
 */
export class LeavePolicyChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: LEAVE_POLICY_SUBJECTS })
  subject: LeavePolicySubject;

  @ApiProperty({ enum: LEAVE_POLICY_ACTIONS })
  action: LeavePolicyAction;

  /** The type's name, the holiday's date and name, or "Weekly offs". */
  @ApiProperty()
  label: string;

  /** What changed, one sentence each: the settings of a new type, or what an edit moved. Empty for a holiday. */
  @ApiProperty({ type: [String] })
  details: string[];

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class LeavePolicyChangePage implements Page<LeavePolicyChangeResponse> {
  @ApiProperty({ type: [LeavePolicyChangeResponse] })
  items: LeavePolicyChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
