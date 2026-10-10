import { LEAVE_STATUSES, type LeaveStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `GET /leaves`: leave in the caller's scope (`leaveScope`), latest first day first. `userId`
 * narrows to one person (the web passes the caller's id for "My leave"). `toDecide=true` keeps
 * only pending leave the caller may approve. `q` matches the person's name or the reason.
 */
export class ListLeavesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: LEAVE_STATUSES })
  @IsOptional()
  @IsIn(LEAVE_STATUSES, { message: 'Choose a valid status.' })
  status?: LeaveStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId?: string;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'toDecide must be true or false.' })
  toDecide?: boolean;
}
