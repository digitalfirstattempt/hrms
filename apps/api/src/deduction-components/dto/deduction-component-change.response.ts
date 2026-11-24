import {
  DEDUCTION_CATEGORIES,
  DEDUCTION_COMPONENT_ACTIONS,
  type DeductionCategory,
  EMPLOYEE_TYPES,
  ROLES,
  type DeductionComponentAction,
  type EmployeeType,
  type Page,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  PayComponentChangeActor,
  PayComponentFieldsResponse,
} from '../../common/pay-component/pay-component.response.js';

/** A component's fields as an audit row kept them (T-753, D-079). */
export class DeductionFieldsResponse extends PayComponentFieldsResponse {
  /** Null on rows written before the yearly ceiling existed. */
  @ApiProperty({ type: Number, nullable: true })
  yearlyCapPaise: number | null;

  /** OTHER on rows written before the statutory kind existed (T-1340, D-1123). */
  @ApiProperty({ enum: DEDUCTION_CATEGORIES })
  category: DeductionCategory;

  /** Empty on rows written before applicability existed (T-752, D-085). */
  @ApiProperty({ enum: ROLES, isArray: true })
  appliesToRoles: Role[];

  @ApiProperty({ enum: EMPLOYEE_TYPES, isArray: true })
  appliesToEmployeeTypes: EmployeeType[];

  /** Empty on rows written before department scope existed (T-2337). */
  @ApiProperty({ type: [String] })
  appliesToDepartments: string[];

  /** The version's first day, `YYYY-MM-DD`; null on rows written before versions existed (T-2337). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;
}

export class DeductionChangeActor extends PayComponentChangeActor {}

/**
 * One row of the deduction components' change log, newest first (T-753, D-079). `from` is null on
 * CREATED; on ARCHIVED `from` and `to` are the same fields.
 */
export class DeductionComponentChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEDUCTION_COMPONENT_ACTIONS })
  action: DeductionComponentAction;

  @ApiProperty({ type: DeductionFieldsResponse, nullable: true })
  from: DeductionFieldsResponse | null;

  @ApiProperty({ type: DeductionFieldsResponse })
  to: DeductionFieldsResponse;

  @ApiProperty({ type: DeductionChangeActor })
  changedBy: DeductionChangeActor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DeductionComponentChangePage implements Page<DeductionComponentChangeResponse> {
  @ApiProperty({ type: [DeductionComponentChangeResponse] })
  items: DeductionComponentChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
