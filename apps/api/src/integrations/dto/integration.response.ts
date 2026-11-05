import {
  INTEGRATION_CHANGE_KINDS,
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_EVENTS,
  type IntegrationChangeKind,
  type Page,
  type WebhookDeliveryStatus,
  type WebhookEvent,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** An integration as the Owner sees it. The signing secret is never in it after the call that made it. */
export class IntegrationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ description: 'The https address events are sent to.' })
  targetUrl: string;

  @ApiProperty({ enum: WEBHOOK_EVENTS, isArray: true })
  events: WebhookEvent[];

  @ApiProperty({
    description:
      'The last four characters of the signing secret, to tell secrets apart.',
  })
  secretHint: string;

  @ApiProperty({
    description: 'False while paused: nothing is sent and deliveries wait.',
  })
  active: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    description: 'Deliveries waiting for their first or next try.',
  })
  pendingCount: number;

  @ApiProperty({ description: 'Deliveries that used every try.' })
  failedCount: number;

  @ApiProperty({ type: String })
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Returned once, by the call that creates an integration or replaces its secret. Store `secret` now: it cannot be shown again. */
export class IntegrationSecretResponse extends IntegrationResponse {
  @ApiProperty({ description: 'The signing secret, shown only in this reply.' })
  secret: string;
}

export class IntegrationPage implements Page<IntegrationResponse> {
  @ApiProperty({ type: [IntegrationResponse] })
  items: IntegrationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class WebhookDeliveryResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    description: 'An event from the list, or webhook.ping for a test.',
  })
  event: string;

  @ApiProperty({ enum: WEBHOOK_DELIVERY_STATUSES })
  status: WebhookDeliveryStatus;

  @ApiProperty({ description: 'Tries made so far.' })
  attempts: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the next try is due while waiting.',
  })
  nextAttemptAt: string;

  @ApiProperty({ type: Number, nullable: true })
  lastStatusCode: number | null;

  @ApiProperty({ type: String, nullable: true })
  lastError: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deliveredAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class WebhookDeliveryPage implements Page<WebhookDeliveryResponse> {
  @ApiProperty({ type: [WebhookDeliveryResponse] })
  items: WebhookDeliveryResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class IntegrationChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INTEGRATION_CHANGE_KINDS })
  kind: IntegrationChangeKind;

  @ApiProperty({ type: String })
  changedByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class IntegrationChangePage implements Page<IntegrationChangeResponse> {
  @ApiProperty({ type: [IntegrationChangeResponse] })
  items: IntegrationChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
