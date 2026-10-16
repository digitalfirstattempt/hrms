import {
  ROLES,
  USER_CHANGE_KINDS,
  type Page,
  type Role,
  type UserChangeKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ReportsToSummary } from './employee.response.js';

/**
 * One row of a person's change log (T-414, T-450, D-060). `kind` says which pair is filled: ROLE
 * has `fromRole` / `toRole`; REPORTING_LINE has `fromReportsTo` / `toReportsTo` (either may be
 * null = reports to no one); ARCHIVE has neither (active to archived at `createdAt`).
 */
export class EmployeeChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: USER_CHANGE_KINDS })
  kind: UserChangeKind;

  @ApiProperty({ enum: ROLES, nullable: true })
  fromRole: Role | null;

  @ApiProperty({ enum: ROLES, nullable: true })
  toRole: Role | null;

  @ApiProperty({ type: ReportsToSummary, nullable: true })
  fromReportsTo: ReportsToSummary | null;

  @ApiProperty({ type: ReportsToSummary, nullable: true })
  toReportsTo: ReportsToSummary | null;

  @ApiProperty({ type: ReportsToSummary })
  changedBy: ReportsToSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class EmployeeChangePage implements Page<EmployeeChangeResponse> {
  @ApiProperty({ type: [EmployeeChangeResponse] })
  items: EmployeeChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
