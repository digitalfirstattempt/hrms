import { CLIENT_STATUSES, type ClientStatus, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/**
 * One row of a client's change log (T-208, D-062): a change of its manager or status, or the
 * first row when it was created (`fromManager` and `fromStatus` are null then). Both pairs are
 * always filled; a field that did not change is the same on both sides.
 */
export class ClientChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: ClientManager, nullable: true })
  fromManager: ClientManager | null;

  @ApiProperty({ type: ClientManager })
  toManager: ClientManager;

  @ApiProperty({ enum: CLIENT_STATUSES, nullable: true })
  fromStatus: ClientStatus | null;

  @ApiProperty({ enum: CLIENT_STATUSES })
  toStatus: ClientStatus;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientChangePage implements Page<ClientChangeResponse> {
  @ApiProperty({ type: [ClientChangeResponse] })
  items: ClientChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
