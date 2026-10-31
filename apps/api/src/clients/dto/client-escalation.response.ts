import {
  CLIENT_ESCALATION_STATUSES,
  type ClientEscalationStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** The client an escalation is about, shown in the cross-client list. */
export class ClientEscalationClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The human code number; the web app shows it as CLI-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** An issue at a client that needs immediate attention (T-784, D-115). */
export class ClientEscalationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: ClientEscalationClient })
  client: ClientEscalationClient;

  @ApiProperty({ enum: CLIENT_ESCALATION_STATUSES })
  status: ClientEscalationStatus;

  /** What needs attention, as written when it was raised. */
  @ApiProperty()
  note: string;

  @ApiProperty({ type: ClientManager })
  raisedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** How it was resolved. Set with `resolvedBy` and `resolvedAt` when `status` is RESOLVED, else null. */
  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;

  @ApiProperty({ type: ClientManager, nullable: true })
  resolvedBy: ClientManager | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;
}

export class ClientEscalationPage implements Page<ClientEscalationResponse> {
  @ApiProperty({ type: [ClientEscalationResponse] })
  items: ClientEscalationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
