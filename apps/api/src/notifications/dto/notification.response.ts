import {
  NOTIFICATION_KINDS,
  SLA_CLOCKS,
  type NotificationKind,
  type Page,
  type SlaClock,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One in-app notification for the signed-in user. */
export class NotificationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  @ApiProperty()
  message: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  taskId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  meetingId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'YYYY-MM of a reward notice, or of the payslip a failed or reversed salary payment is about',
  })
  month: string | null;

  @ApiProperty({
    enum: SLA_CLOCKS,
    nullable: true,
    description: 'The clock an SLA_BREACHED notice is about',
  })
  slaClock: SlaClock | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "The client a fee revision notice is about; it opens that client's sheet",
  })
  clientId: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class NotificationPage implements Page<NotificationResponse> {
  @ApiProperty({ type: [NotificationResponse] })
  items: NotificationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** How many notifications are unread (`GET /notifications/unread-count`), or were marked read. */
export class NotificationCount {
  @ApiProperty()
  count: number;
}
