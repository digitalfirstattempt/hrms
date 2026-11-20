import { ApiProperty } from '@nestjs/swagger';
import {
  NOTIFICATION_KINDS,
  type NotificationKind,
  type Page,
} from '@fa/shared';

/** One unread vendor portal notice (T-2153, D-22153): what it is about and the sentence written for the vendor. */
export class PortalNotification {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  /** The kind's label, e.g. "Vendor approved". */
  @ApiProperty()
  label: string;

  @ApiProperty()
  message: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;
}

/** Unread notices only, newest first; a read one is gone from the list. */
export class PortalNotificationPage implements Page<PortalNotification> {
  @ApiProperty({ type: [PortalNotification] })
  items: PortalNotification[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
