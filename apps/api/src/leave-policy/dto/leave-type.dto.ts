import { MAX_LEAVE_NAME_LENGTH } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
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
