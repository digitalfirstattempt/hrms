import {
  DEDUCTION_CATEGORIES,
  EMPLOYEE_TYPES,
  ROLES,
  type DeductionCategory,
  type EmployeeType,
  type Page,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PayComponentResponse } from '../../common/pay-component/pay-component.response.js';

/** A payroll deduction component (T-505, D-077). */
export class DeductionComponentResponse extends PayComponentResponse {
  /** Yearly ceiling in paise per person (1 April to 31 March), or null for none (T-753, D-079). */
  @ApiProperty({ type: Number, nullable: true })
  yearlyCapPaise: number | null;

  /** The statutory kind (T-1340, D-1123). */
  @ApiProperty({ enum: DEDUCTION_CATEGORIES })
  category: DeductionCategory;

  /** Roles that pay it; empty = every role (T-752, D-085). */
  @ApiProperty({ enum: ROLES, isArray: true })
  appliesToRoles: Role[];

  /** Employee types that pay it; empty = every type (T-752, D-085). */
  @ApiProperty({ enum: EMPLOYEE_TYPES, isArray: true })
  appliesToEmployeeTypes: EmployeeType[];

  /** Department keys (lower case) that pay it; empty = every department (T-2337, D-22337). */
  @ApiProperty({ type: [String] })
  appliesToDepartments: string[];

  /** First day this version is in force, `YYYY-MM-DD` (T-2337, D-22337). */
  @ApiProperty({ type: String, format: 'date' })
  effectiveFrom: string;

  /** 1 for the first version of a component. */
  @ApiProperty()
  version: number;

  /** Groups the versions of one component; overrides follow it. */
  @ApiProperty({ format: 'uuid' })
  seriesId: string;

  /** True for the version in force today (the latest one that has started). */
  @ApiProperty()
  inForce: boolean;
}

export class DeductionComponentPage implements Page<DeductionComponentResponse> {
  @ApiProperty({ type: [DeductionComponentResponse] })
  items: DeductionComponentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
