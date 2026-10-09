import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** The signed-in user's notifications, newest first. */
export class ListNotificationsQuery extends PaginationQuery {
  /** `true`: unread only. */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Unread must be true or false.' })
  unread?: boolean;
}
