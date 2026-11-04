import {
  CLIENT_APPROVAL_STATUSES,
  type ClientApprovalStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One decision in a client's approval trail (T-831, D-224). */
export class ClientApprovalChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CLIENT_APPROVAL_STATUSES })
  fromStatus: ClientApprovalStatus;

  @ApiProperty({ enum: CLIENT_APPROVAL_STATUSES })
  toStatus: ClientApprovalStatus;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientApprovalChangePage implements Page<ClientApprovalChangeResponse> {
  @ApiProperty({ type: [ClientApprovalChangeResponse] })
  items: ClientApprovalChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
