import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** A person at a client, and the body of create, update and archive. */
export class ClientContactResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty()
  isPrimary: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    type: ClientManager,
    nullable: true,
    description: 'Who archived it (T-461). Null while active.',
  })
  archivedBy: ClientManager | null;
}

export class ClientContactPage implements Page<ClientContactResponse> {
  @ApiProperty({ type: [ClientContactResponse] })
  items: ClientContactResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
