import { ROLES, type Role } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches name, email, designation or department. Archived people are left out, unless
 * `archived=true` lists only the archived ones the caller may edit (T-451).
 */
export class ListEmployeesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: ROLES })
  @IsOptional()
  @IsIn(ROLES, { message: 'Choose a valid role.' })
  role?: Role;

  @ApiPropertyOptional({
    description:
      'true lists archived people in the caller\'s edit scope instead of active ones.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'archived must be true or false.' })
  archived?: boolean;
}
