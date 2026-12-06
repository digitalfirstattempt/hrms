import { ApiPropertyOptional, type ApiPropertyOptions } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { NOTIFICATION_KINDS, type NotificationKind } from '@fa/shared';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** A repeated key arrives as an array, a single one as a string (comma-separated allowed): both become a list. */
export function toKindList({ value }: { value: unknown }): unknown {
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return value;
}

/** `kinds` filter shared by the staff list and the vendor portal list (T-2343). */
export const KINDS_QUERY_DOC: ApiPropertyOptions = {
  enum: NOTIFICATION_KINDS,
  isArray: true,
  description: 'Only these kinds. Repeat the key or separate with commas.',
};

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

  /** Only this kind of notification. */
  @ApiPropertyOptional({ enum: NOTIFICATION_KINDS })
  @IsOptional()
  @IsIn(NOTIFICATION_KINDS, {
    message: 'Choose a notification kind from the list.',
  })
  kind?: NotificationKind;

  /** Only these kinds (T-2343): the reminder popup asks for its unread popup kinds. */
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
