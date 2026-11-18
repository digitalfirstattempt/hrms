import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One uploaded file of a client's GST certificate (T-1701, D-2131). The storage key is never sent. */
export class ClientGstCertificateResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'Numbered from 1. The highest is current.' })
  version: number;

  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: ['application/pdf', 'image/jpeg', 'image/png'] })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  @ApiProperty({ type: ClientManager })
  uploadedBy: ClientManager;
}

export class ClientGstCertificatePage implements Page<ClientGstCertificateResponse> {
  @ApiProperty({ type: [ClientGstCertificateResponse] })
  items: ClientGstCertificateResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
