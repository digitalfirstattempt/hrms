import {
  CLIENT_APPROVAL_STATUSES,
  type ClientApprovalStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One field of a commercial change that sent the client back to pending (T-2052, D-2171). */
export class ClientApprovalFieldChange {
  @ApiProperty({
    description:
      'A commercial field key (`feePaise`, `creditDays`, ...) or `agreement.<key>` for a client agreement fee term.',
  })
  field: string;

  @ApiProperty({ type: String, nullable: true })
  fromValue: string | null;

  @ApiProperty({ type: String, nullable: true })
  toValue: string | null;
}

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

  @ApiProperty({
    type: [ClientApprovalFieldChange],
    description:
      'The field-level before and after of the commercial change that returned the client to pending; empty for a decision. Empty for a role that may not see client fees (FLOW-016).',
  })
  changes: ClientApprovalFieldChange[];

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
