import {
  EMPLOYEE_TYPES,
  MAX_LEAVE_NAME_LENGTH,
  type EmployeeType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim } from '../../common/text.js';

const NAME = 'Enter a name for the leave type.';
const ALLOWANCE = 'The yearly allowance is a whole number of days, 1 to 366.';
const CARRY = 'Carry-forward is a whole number of days, 0 to 366.';
const PRORATE = 'Say whether the first year is pro-rated.';
const TYPES_LIST = 'Employee types must be a list.';
const TYPES_EACH = 'List each employee type once.';
const TYPES_VALID = 'Choose valid employee types.';
const COMP_OFF = 'Say whether this is the comp-off leave type.';

/**
 * `POST /leave-policy/types`: a new leave type, in use at once. Only a paid type has an allowance;
 * no allowance means no cap. The service refuses an allowance on an unpaid type and a name already taken.
 */
export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'Casual leave' })
  @Transform(trim)
  @IsString({ message: NAME })
  @IsNotEmpty({ message: NAME })
  @MaxLength(MAX_LEAVE_NAME_LENGTH)
  name: string;

  @ApiProperty()
  @IsBoolean({ message: 'Say whether the leave is paid.' })
  paid: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 366,
    description: 'Days per India calendar year; empty for no cap.',
  })
  @IsOptional()
  @IsInt({ message: ALLOWANCE })
  @Min(1, { message: ALLOWANCE })
  @Max(366, { message: ALLOWANCE })
  yearlyAllowanceDays?: number | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 366,
    description:
      'Most unused days of last year that add to this year. 0 or empty for none. Needs an allowance (T-762, D-087).',
  })
  @IsOptional()
  @IsInt({ message: CARRY })
  @Min(0, { message: CARRY })
  @Max(366, { message: CARRY })
  carryForwardDays?: number;

  @ApiPropertyOptional({
    description:
      'A person who joined this year gets the allowance by the months left. Needs an allowance.',
  })
  @IsOptional()
  @IsBoolean({ message: PRORATE })
  prorateFirstYear?: boolean;

  @ApiPropertyOptional({
    enum: EMPLOYEE_TYPES,
    isArray: true,
    description:
      'Only these employee types may ask for it. Empty for every type.',
  })
  @IsOptional()
  @IsArray({ message: TYPES_LIST })
  @ArrayUnique({ message: TYPES_EACH })
  @IsIn(EMPLOYEE_TYPES, { each: true, message: TYPES_VALID })
  appliesToEmployeeTypes?: EmployeeType[];

  @ApiPropertyOptional({
    description:
      'The comp-off type (T-2190, D-22190): its allowance is the comp-off credits earned for work on holidays. Paid, with no yearly allowance, carry-forward or pro-rating; one per agency.',
  })
  @IsOptional()
  @IsBoolean({ message: COMP_OFF })
  compOff?: boolean;
}

/** `PATCH /leave-policy/types/:id`: any of the fields; `yearlyAllowanceDays: null` removes the cap. */
export class UpdateLeaveTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString({ message: NAME })
  @IsNotEmpty({ message: NAME })
  @MaxLength(MAX_LEAVE_NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Say whether the leave is paid.' })
  paid?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 366,
  })
  @IsOptional()
  @IsInt({ message: ALLOWANCE })
  @Min(1, { message: ALLOWANCE })
  @Max(366, { message: ALLOWANCE })
  yearlyAllowanceDays?: number | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 366,
    description:
      'Most unused days of last year that add to this year. 0 or empty for none. Needs an allowance (T-762, D-087).',
  })
  @IsOptional()
  @IsInt({ message: CARRY })
  @Min(0, { message: CARRY })
  @Max(366, { message: CARRY })
  carryForwardDays?: number;

  @ApiPropertyOptional({
    description:
      'A person who joined this year gets the allowance by the months left. Needs an allowance.',
  })
  @IsOptional()
  @IsBoolean({ message: PRORATE })
  prorateFirstYear?: boolean;

  @ApiPropertyOptional({
    enum: EMPLOYEE_TYPES,
    isArray: true,
    description:
      'Only these employee types may ask for it. Empty for every type.',
  })
  @IsOptional()
  @IsArray({ message: TYPES_LIST })
  @ArrayUnique({ message: TYPES_EACH })
  @IsIn(EMPLOYEE_TYPES, { each: true, message: TYPES_VALID })
  appliesToEmployeeTypes?: EmployeeType[];

  @ApiPropertyOptional({
    description:
      'Make it, or stop it being, the comp-off type (T-2190, D-22190). Its allowance is then the credits earned.',
  })
  @IsOptional()
  @IsBoolean({ message: COMP_OFF })
  compOff?: boolean;

  @ApiPropertyOptional({
    description: 'Off keeps old requests and hides it from new ones.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Say whether the leave type is in use.' })
  active?: boolean;
}

/** `GET /leave-policy/types`: all types by name; `active` narrows to the ones in use or retired. */
export class ListLeaveTypesQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'active must be true or false.' })
  active?: boolean;
}
