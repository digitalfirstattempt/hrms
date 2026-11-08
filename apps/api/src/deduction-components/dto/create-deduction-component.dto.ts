import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  DEDUCTION_CATEGORIES,
  EMPLOYEE_TYPES,
  ROLES,
  type DeductionCategory,
  type EmployeeType,
  type Role,
} from '@fa/shared';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  CreatePayComponentDto,
  PAY_INT_MAX,
} from '../../common/pay-component/create-pay-component.dto.js';

/** `POST /deduction-components` (T-505, D-077). Owner only. Rules across fields are checked by the service. */
export class CreateDeductionComponentDto extends CreatePayComponentDto {
  /**
   * Yearly ceiling in paise per person (financial year, 1 April to 31 March), for statutory caps.
   * Leave out or null for none. Allowed on both kinds (T-753, D-079).
   */
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1 })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'The yearly cap must be a whole number of paise.' })
  @Min(1, { message: 'The yearly cap must be more than 0.' })
  @Max(PAY_INT_MAX, { message: 'The yearly cap is too large.' })
  yearlyCapPaise?: number | null;

  /** The statutory kind: the EPFO and ESIC upload layouts read the employee share by it (T-1340, D-1123). Leave out for OTHER. */
  @ApiPropertyOptional({ enum: DEDUCTION_CATEGORIES })
  @IsOptional()
  @IsIn(DEDUCTION_CATEGORIES, { message: 'Choose a valid category.' })
  category?: DeductionCategory;

  /** Only people with one of these roles pay it. Leave out or empty for every role (T-752, D-085). */
  @ApiPropertyOptional({ enum: ROLES, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Roles must be a list.' })
  @ArrayUnique({ message: 'List each role once.' })
  @IsIn(ROLES, { each: true, message: 'Choose valid roles.' })
  appliesToRoles?: Role[];

  /** Only people of one of these employee types pay it. Leave out or empty for every type (T-752, D-085). */
  @ApiPropertyOptional({ enum: EMPLOYEE_TYPES, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Employee types must be a list.' })
  @ArrayUnique({ message: 'List each employee type once.' })
  @IsIn(EMPLOYEE_TYPES, { each: true, message: 'Choose valid employee types.' })
  appliesToEmployeeTypes?: EmployeeType[];
}
