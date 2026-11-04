import {
  CLIENT_COMMERCIAL_MODELS,
  type ClientCommercialModel,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** A CTC band of a SLAB fee. Exactly one of `flatPaise` and `basisPoints` is set. */
export class FeeSlabBody {
  /** Highest annual CTC in paise the band covers; null on the last band (no upper limit). */
  @ApiProperty({ type: Number, nullable: true })
  upToCtcPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  flatPaise: number | null;

  /** Share of the whole CTC in basis points. */
  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;
}

/** One instalment of a MILESTONE fee. */
export class FeeMilestoneBody {
  @ApiProperty()
  label: string;

  /** Days after the joining date the instalment falls due. */
  @ApiProperty()
  afterDays: number;

  /** Share of the fee in basis points; all instalments add up to 10000. */
  @ApiProperty()
  shareBasisPoints: number;
}

/** The terms a client's placement fee is worked out from (T-893, D-267). */
export class ClientCommercialResponse {
  @ApiProperty({ enum: CLIENT_COMMERCIAL_MODELS })
  model: ClientCommercialModel;

  /** FLAT and MILESTONE: the fee in paise (D-012's `clients.feePaise`). */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  /** PERCENT_OF_CTC: the share of annual CTC in basis points. */
  @ApiProperty({ type: Number, nullable: true })
  feeBasisPoints: number | null;

  /** Floor in paise for a percentage fee. */
  @ApiProperty({ type: Number, nullable: true })
  minFeePaise: number | null;

  @ApiProperty({ type: [FeeSlabBody] })
  slabs: FeeSlabBody[];

  @ApiProperty({ type: [FeeMilestoneBody] })
  milestones: FeeMilestoneBody[];

  /** Version of the latest snapshot; 0 while the terms were never saved here. */
  @ApiProperty()
  version: number;
}

/** The terms as they stood after one change. */
export class ClientCommercialSnapshotResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  version: number;

  @ApiProperty({ enum: CLIENT_COMMERCIAL_MODELS })
  model: ClientCommercialModel;

  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  feeBasisPoints: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minFeePaise: number | null;

  @ApiProperty({ type: [FeeSlabBody] })
  slabs: FeeSlabBody[];

  @ApiProperty({ type: [FeeMilestoneBody] })
  milestones: FeeMilestoneBody[];

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientCommercialSnapshotPage implements Page<ClientCommercialSnapshotResponse> {
  @ApiProperty({ type: [ClientCommercialSnapshotResponse] })
  items: ClientCommercialSnapshotResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class FeeInstalmentBody {
  @ApiProperty()
  label: string;

  @ApiProperty()
  afterDays: number;

  @ApiProperty()
  amountPaise: number;
}

/** What the saved terms charge for one placement at a given CTC. */
export class ClientFeeQuoteResponse {
  @ApiProperty()
  feePaise: number;

  @ApiProperty({ type: [FeeInstalmentBody] })
  instalments: FeeInstalmentBody[];
}
