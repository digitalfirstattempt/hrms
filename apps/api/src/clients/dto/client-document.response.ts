import {
  CLIENT_DOCUMENT_KINDS,
  type ClientDocumentKind,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One of a client's own papers (T-2346, D-22346). The storage key is never sent. */
export class ClientDocumentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CLIENT_DOCUMENT_KINDS })
  kind: ClientDocumentKind;

  @ApiProperty()
  label: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: ['application/pdf', 'image/jpeg', 'image/png'] })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: ClientManager })
  uploadedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({ type: ClientManager, nullable: true })
  archivedBy: ClientManager | null;
}

export class ClientDocumentPage implements Page<ClientDocumentResponse> {
  @ApiProperty({ type: [ClientDocumentResponse] })
  items: ClientDocumentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
