import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { NOTIFICATION_KINDS, type NotificationKind } from '@fa/shared';
import { ArrayMaxSize, IsArray, IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import {
  KINDS_QUERY_DOC,
  toKindList,
} from '../../notifications/dto/list-notifications.query.js';

/** The vendor's unread portal notices (T-2153), optionally only some kinds (T-2343, the vendor reminder popup). */
export class ListPortalNotificationsQuery extends PaginationQuery {
  /** The list is unread only already; `true` is accepted so the web asks the same way as the staff popup. */
  @ApiPropertyOptional({ type: Boolean, enum: [true] })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value,
  )
  @IsIn([true], { message: 'This list shows unread notices only.' })
  unread?: true;

  @ApiPropertyOptional(KINDS_QUERY_DOC)
  @IsOptional()
  @Transform(toKindList)
  @IsArray({ message: 'Choose notification kinds from the list.' })
  @ArrayMaxSize(NOTIFICATION_KINDS.length, {
    message: 'Choose fewer notification kinds.',
  })
  @IsIn(NOTIFICATION_KINDS, {
    each: true,
    message: 'Choose notification kinds from the list.',
  })
  kinds?: NotificationKind[];
}
