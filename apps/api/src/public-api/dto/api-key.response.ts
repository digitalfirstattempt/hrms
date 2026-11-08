import { ApiProperty } from '@nestjs/swagger';

/** A public API key as the Owner sees it. The key itself is never in it after the call that made it. */
export class ApiKeyResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({
    description: 'The first characters of the key, to tell keys apart.',
  })
  keyPrefix: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt: string | null;

  @ApiProperty({ type: String })
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Returned once, by the call that makes a key. Store `key` now: it cannot be shown again. */
export class ApiKeySecretResponse extends ApiKeyResponse {
  @ApiProperty({ description: 'The key, shown only in this reply.' })
  key: string;
}

export class ApiKeyPage {
  @ApiProperty({ type: [ApiKeyResponse] })
  items: ApiKeyResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** `GET /public/v1/ping`: proves the key works and says whose it is. */
export class PublicPingResponse {
  @ApiProperty({ example: true })
  ok: boolean;

  @ApiProperty({ description: 'The agency the key belongs to.' })
  agency: string;
}
