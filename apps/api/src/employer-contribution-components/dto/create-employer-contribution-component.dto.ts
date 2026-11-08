import {
  EMPLOYEE_TYPES,
  EMPLOYER_COST_CATEGORIES,
  EMPLOYER_COST_ROUNDINGS,
  WAGE_BASES,
  WAGE_CEILING_RULES,
  type EmployeeType,
  type EmployerCostCategory,
  type EmployerCostRounding,
  type WageBase,
  type WageCeilingRule,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  CreatePayComponentDto,
  PAY_INT_MAX,
} from '../../common/pay-component/create-pay-component.dto.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `POST /employer-contribution-components` (T-754, D-086; T-900, D-357). Owner only. Rules across fields (dates, ceiling and
 * kind, overlapping versions) are checked by the service.
 */
export class CreateEmployerContributionComponentDto extends CreatePayComponentDto {
  @ApiPropertyOptional({ enum: EMPLOYER_COST_CATEGORIES, default: 'OTHER' })
  @IsOptional()
  @IsIn(EMPLOYER_COST_CATEGORIES, { message: 'Choose a valid category.' })
  category?: EmployerCostCategory;

  /** First day in force, `YYYY-MM-DD`. Left out = from the beginning (2000-01-01). */
  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the start day as YYYY-MM-DD.' })
  effectiveFrom?: string;

  /** Last day in force, `YYYY-MM-DD`. Null or left out = no end. */
  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-03-31' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(DAY, { message: 'Enter the end day as YYYY-MM-DD.' })
  effectiveTo?: string | null;

  /** Employee types it applies to. None listed = every type. */
  @ApiPropertyOptional({ enum: EMPLOYEE_TYPES, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Employee types must be a list.' })
  @ArrayUnique({ message: 'List each employee type once.' })
  @IsIn(EMPLOYEE_TYPES, { each: true, message: 'Choose valid employee types.' })
  appliesToEmployeeTypes?: EmployeeType[];

  /** Monthly wage ceiling in paise. Null or left out = none. */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The wage ceiling must be a whole number of paise.' })
  @Min(1, { message: 'The wage ceiling must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The wage ceiling is too large.' })
  wageCeilingPaise?: number | null;

  @ApiPropertyOptional({ enum: WAGE_CEILING_RULES, default: 'CAP_BASE' })
  @IsOptional()
  @IsIn(WAGE_CEILING_RULES, { message: 'Choose what the ceiling does.' })
  ceilingRule?: WageCeilingRule;

  /** The wage the percentage and the ceiling work on. Basic falls back to the gross for a person with no basic set. */
  @ApiPropertyOptional({ enum: WAGE_BASES, default: 'GROSS' })
  @IsOptional()
  @IsIn(WAGE_BASES, { message: 'Choose the gross salary or the basic wage.' })
  wageBase?: WageBase;

  @ApiPropertyOptional({
    enum: EMPLOYER_COST_ROUNDINGS,
    default: 'PAISE_HALF_UP',
  })
  @IsOptional()
  @IsIn(EMPLOYER_COST_ROUNDINGS, { message: 'Choose a valid rounding.' })
  rounding?: EmployerCostRounding;
}
