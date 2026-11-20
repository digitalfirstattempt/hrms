import {
  NOTIFICATION_EMAIL_STATUSES,
  NOTIFICATION_KINDS,
  type NotificationEmailStatus,
  type NotificationKind,
  type Page,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `GET /notification-events/emails` (T-2168, D-2168): the agency's notification email send log, newest first.
 * `from` and `to` are India days, both inclusive, on the day the email was queued. `q` matches the recipient's
 * address or name, or the subject (ignoring case).
 */
export class ListNotificationEmailsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: NOTIFICATION_KINDS })
  @IsOptional()
  @IsIn(NOTIFICATION_KINDS, { message: 'Choose a valid notification.' })
  kind?: NotificationKind;

  @ApiPropertyOptional({ enum: NOTIFICATION_EMAIL_STATUSES })
  @IsOptional()
  @IsIn(NOTIFICATION_EMAIL_STATUSES, { message: 'Choose a valid status.' })
  status?: NotificationEmailStatus;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the from date as YYYY-MM-DD.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DAY, { message: 'Enter the to date as YYYY-MM-DD.' })
  to?: string;
}

/** One notification email: who it went to, what it was about and how it stands. */
export class NotificationEmailLogItem {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  @ApiProperty()
  label: string;

  @ApiProperty({ description: 'true = the reminder for an unread notice.' })
  reminder: boolean;

  @ApiProperty()
  subject: string;

  @ApiProperty({ description: "The staff member's or the vendor's name." })
  recipientName: string;

  @ApiProperty()
  recipientEmail: string;

  @ApiProperty({ description: "true = a vendor's main login (T-2153)." })
  toVendor: boolean;

  @ApiProperty({ description: 'How many addresses were copied.' })
  ccCount: number;

  @ApiProperty({ enum: NOTIFICATION_EMAIL_STATUSES })
  status: NotificationEmailStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why it was skipped or failed.',
  })
  error: string | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'Queued at.' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt: string | null;
}

export class NotificationEmailLogPage implements Page<NotificationEmailLogItem> {
  @ApiProperty({ type: [NotificationEmailLogItem] })
  items: NotificationEmailLogItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
