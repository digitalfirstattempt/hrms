import {
  EMPLOYEE_TYPES,
  PAYMENT_FREQUENCIES,
  ROLES,
  type EmployeeType,
  type Page,
  type PaymentFrequency,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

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

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  employeeType: EmployeeType;

  @ApiProperty({ enum: PAYMENT_FREQUENCIES })
  paymentFrequency: PaymentFrequency;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class EmployeePage implements Page<EmployeeResponse> {
  @ApiProperty({ type: [EmployeeResponse] })
  items: EmployeeResponse[];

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
