import {
  EMPLOYEE_TYPES,
  EMPLOYER_COST_CATEGORIES,
  EMPLOYER_COST_ROUNDINGS,
  WAGE_BASES,
  WAGE_CEILING_RULES,
  type EmployeeType,
  type EmployerCostCategory,
  type EmployerCostRounding,
  type Page,
  type WageBase,
  type WageCeilingRule,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  PayComponentFieldsResponse,
  PayComponentResponse,
} from '../../common/pay-component/pay-component.response.js';

/** An employer cost version (T-754, D-086; T-900, D-357). */
export class EmployerContributionComponentResponse extends PayComponentResponse {
  @ApiProperty({ enum: EMPLOYER_COST_CATEGORIES })
  category: EmployerCostCategory;

  @ApiProperty({ example: '2026-04-01' })
  effectiveFrom: string;

  @ApiProperty({ type: String, nullable: true })
  effectiveTo: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES, isArray: true })
  appliesToEmployeeTypes: EmployeeType[];

  @ApiProperty({ type: Number, nullable: true })
  wageCeilingPaise: number | null;

  @ApiProperty({ enum: WAGE_CEILING_RULES })
  ceilingRule: WageCeilingRule;

  @ApiProperty({ enum: WAGE_BASES })
  wageBase: WageBase;

  @ApiProperty({ enum: EMPLOYER_COST_ROUNDINGS })
  rounding: EmployerCostRounding;

  /** True once a payslip has copied this version: its rates and dates are then locked, add a new version instead. */
  @ApiProperty()
  inUse: boolean;
}

/** A version's fields as an audit row kept them. */
export class EmployerContributionFieldsResponse extends PayComponentFieldsResponse {
  @ApiProperty({ enum: EMPLOYER_COST_CATEGORIES })
  category: EmployerCostCategory;

  @ApiProperty({ example: '2026-04-01' })
  effectiveFrom: string;

  @ApiProperty({ type: String, nullable: true })
  effectiveTo: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES, isArray: true })
  appliesToEmployeeTypes: EmployeeType[];

  @ApiProperty({ type: Number, nullable: true })
  wageCeilingPaise: number | null;

  @ApiProperty({ enum: WAGE_CEILING_RULES })
  ceilingRule: WageCeilingRule;

  @ApiProperty({ enum: WAGE_BASES })
  wageBase: WageBase;

  @ApiProperty({ enum: EMPLOYER_COST_ROUNDINGS })
  rounding: EmployerCostRounding;
}

export class EmployerContributionComponentPage implements Page<EmployerContributionComponentResponse> {
  @ApiProperty({ type: [EmployerContributionComponentResponse] })
  items: EmployerContributionComponentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
