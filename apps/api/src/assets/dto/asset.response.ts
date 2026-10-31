import { ASSET_TYPES, type AssetType, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Who holds an asset now. */
export class AssetHolder {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One live (not archived) asset and who holds it now. */
export class AssetResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ASSET_TYPES })
  type: AssetType;

  @ApiProperty()
  tag: string;

  @ApiProperty({ type: String, nullable: true })
  serial: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The person holding it now, or null when it is in stock. */
  @ApiProperty({ type: AssetHolder, nullable: true })
  holder: AssetHolder | null;
}

export class AssetPage implements Page<AssetResponse> {
  @ApiProperty({ type: [AssetResponse] })
  items: AssetResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
