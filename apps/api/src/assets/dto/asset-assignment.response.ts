import { ASSET_TYPES, type AssetType, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The asset on an assignment: enough to name it. */
export class AssignedAsset {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ASSET_TYPES })
  type: AssetType;

  @ApiProperty()
  tag: string;

  @ApiProperty({ type: String, nullable: true })
  serial: string | null;
}

/** Who gave an asset out or took it back. */
export class AssetActor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One stretch of a person holding an asset. `returnedOn` null means they hold it now. */
export class AssetAssignmentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: AssignedAsset })
  asset: AssignedAsset;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  fromDate: string;

  /** Business date, `YYYY-MM-DD`; null while the person holds it. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  returnedOn: string | null;

  /** Audit: when it was given out and by whom. */
  @ApiProperty({ type: String, format: 'date-time' })
  assignedAt: string;

  @ApiProperty({ type: AssetActor })
  assignedBy: AssetActor;

  /** Audit: when it was taken back and by whom; both null while held. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  returnedAt: string | null;

  @ApiProperty({ type: AssetActor, nullable: true })
  returnedBy: AssetActor | null;
}

export class AssetAssignmentPage implements Page<AssetAssignmentResponse> {
  @ApiProperty({ type: [AssetAssignmentResponse] })
  items: AssetAssignmentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
