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
