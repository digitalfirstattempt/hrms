import {
  EMPLOYEE_TYPES,
  EMPLOYER_COST_CATEGORIES,
  WAGE_BASES,
  type EmployeeType,
  type EmployerCostCategory,
  type WageBase,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export const PREVIEW_SKIPS = [
  'EMPLOYEE_TYPE',
  'ABOVE_CEILING',
  'EXEMPT',
  'ZERO',
] as const;
export type PreviewSkip = (typeof PREVIEW_SKIPS)[number];

/** One version in force for the month and what it comes to for the person. */
export class EmployerCostPreviewLine {
  @ApiProperty({ format: 'uuid' })
  componentId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EMPLOYER_COST_CATEGORIES })
  category: EmployerCostCategory;

  @ApiProperty({ example: '2026-04-01' })
  effectiveFrom: string;

  @ApiProperty({ enum: WAGE_BASES })
  wageBase: WageBase;

  /** The wage the amount is worked out on, after a ceiling. */
  @ApiProperty()
  basePaise: number;

  @ApiProperty()
  amountPaise: number;

  /** Why it comes to nothing, or null. */
  @ApiProperty({ enum: PREVIEW_SKIPS, nullable: true })
  skipped: PreviewSkip | null;
}

/** `GET /employer-contribution-components/preview` (T-900, D-357): what the agency would pay on top for one person and month. */
export class EmployerCostPreviewResponse {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  employeeType: EmployeeType;

  @ApiProperty({ example: '2026-10' })
  month: string;

  /** The month's gross: the salary, or for a weekly-paid person the week's pay times the Mondays of the month. */
  @ApiProperty()
  grossPaise: number;

  /** The month's basic wage, or null when none is set (a cost on the basic wage then uses the gross). */
  @ApiProperty({ type: Number, nullable: true })
  basicPaise: number | null;

  @ApiProperty({ type: [EmployerCostPreviewLine] })
  lines: EmployerCostPreviewLine[];

  @ApiProperty()
  totalPaise: number;
}
