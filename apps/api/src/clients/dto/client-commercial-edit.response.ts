import { type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One changed commercial field of a client, with before and after as text (T-1914, D-1914). */
export class ClientCommercialEditResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    description:
      'A commercial field key (`feePaise`, `creditDays`, ...) or `agreement.<key>` for a client agreement fee term.',
  })
  field: string;

  @ApiProperty({ type: String, nullable: true })
  fromValue: string | null;

  @ApiProperty({ type: String, nullable: true })
  toValue: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientCommercialEditPage implements Page<ClientCommercialEditResponse> {
  @ApiProperty({ type: [ClientCommercialEditResponse] })
  items: ClientCommercialEditResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
