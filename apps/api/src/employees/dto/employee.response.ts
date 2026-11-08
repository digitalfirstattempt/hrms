import {
  ATTENDANCE_STATUSES,
  PRESENCE_STATUSES,
  EMPLOYEE_TYPES,
  PAYMENT_FREQUENCIES,
  RECORD_SCOPES,
  ROLES,
  type AttendanceStatus,
  type PresenceStatus,
  type EmployeeType,
  type Page,
  type PaymentFrequency,
  type RecordScope,
  type Role,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The person someone reports to. */
export class ReportsToSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** A staff member in the directory, and the body of create, update and archive. */
export class EmployeeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ type: ReportsToSummary, nullable: true })
  reportsTo: ReportsToSummary | null;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;

  @ApiProperty({ type: String, nullable: true })
  department: string | null;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  /** Branch (T-865, D-591), free text. Null when none is set. */
  @ApiProperty({ type: String, nullable: true })
  branch: string | null;

  /**
   * The record scope the Owner set (T-865, D-591): null = the role's default. Present only for the Owner; absent
   * for every other role, like `salaryPaise`.
   */
  @ApiPropertyOptional({ enum: RECORD_SCOPES, nullable: true })
  recordScope?: RecordScope | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  employeeType: EmployeeType;

  @ApiProperty({ enum: PAYMENT_FREQUENCIES })
  paymentFrequency: PaymentFrequency;

  /**
   * Gross pay per payment period, integer paise (T-406, D-014). Present only for `SALARY_ROLES`
   * (Owner, Accounts): for every other role the key is absent, not `null`.
   */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description:
      'Gross pay per payment period in paise. Only for the Owner and Accounts; absent for other roles.',
  })
  salaryPaise?: number | null;

  /** The basic part of the salary per payment period, paise (T-1101, D-1120). Present only for `SALARY_ROLES`; null = not split. */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  basicSalaryPaise?: number | null;

  /** Notice period in days (T-1091, D-965). Present only for `SALARY_ROLES`, like the salary; null = none stored. */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  noticePeriodDays?: number | null;

  /** Shift start, `HH:MM` India time (T-106, D-028). Null with `shiftEnd` when no shift is set. */
  @ApiProperty({ type: String, nullable: true, example: '10:00' })
  shiftStart: string | null;

  /** Shift end, `HH:MM` India time. Before `shiftStart` = an overnight shift. */
  @ApiProperty({ type: String, nullable: true, example: '18:00' })
  shiftEnd: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

/** A directory row: the profile plus today's attendance status (T-417, F-049). */
export class EmployeeListItem extends EmployeeResponse {
  /**
   * Where this person is today (D-033): checked in, checked out, on approved leave or not
   * checked in yet. Null when the caller may not see this person's attendance (their
   * attendance scope, golden rule 3): a recruiter sees only their own.
   */
  @ApiProperty({ enum: ATTENDANCE_STATUSES, nullable: true })
  attendanceStatus: AttendanceStatus | null;

  /**
   * Online, idle, on break or offline right now (T-798, F-054). `null` for everyone who is not an Owner, Manager or
   * Team Lead, and for people outside the caller's attendance scope (D-043).
   */
  @ApiProperty({ enum: PRESENCE_STATUSES, nullable: true })
  presence: PresenceStatus | null;
}

export class EmployeePage implements Page<EmployeeListItem> {
  @ApiProperty({ type: [EmployeeListItem] })
  items: EmployeeListItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One person in the org tree, with the active people who report to them. */
export class OrgNode {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  @ApiProperty({ type: () => [OrgNode] })
  reports: OrgNode[];
}
