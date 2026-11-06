import {
  CLIENT_COMMERCIAL_MODELS,
  FEE_REVISION_STATUSES,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type FeeRevisionStatus,
  type Page,
  type StaffingFeeBase,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';
import { FeeMilestoneBody, FeeSlabBody } from './client-commercial.response.js';

/** The fee terms a revision carries, field for field like `ClientCommercialResponse`. */
export class FeeTermsBody {
  @ApiProperty({ enum: CLIENT_COMMERCIAL_MODELS })
  model: ClientCommercialModel;

  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  feeBasisPoints: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minFeePaise: number | null;

  @ApiProperty({ enum: STAFFING_FEE_BASES, nullable: true })
  feeBase: StaffingFeeBase | null;

  @ApiProperty({ type: [FeeSlabBody] })
  slabs: FeeSlabBody[];

  @ApiProperty({ type: [FeeMilestoneBody] })
  milestones: FeeMilestoneBody[];
}

/** One dated revision of a client's fee terms (T-895, D-336). */
export class FeeRevisionResponse extends FeeTermsBody {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty({ type: String, format: 'date' })
  effectiveFrom: string;

  /**
   * Last day the terms apply: the day before the next approved revision starts; null while nothing
   * follows it, and always null unless APPROVED and not superseded.
   */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveTo: string | null;

  /** True when a later decision for the same `effectiveFrom` replaced this approved revision, so it was never in force. */
  @ApiProperty()
  superseded: boolean;

  @ApiProperty({ enum: FEE_REVISION_STATUSES })
  status: FeeRevisionStatus;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  @ApiProperty({ type: ClientManager })
  requestedBy: ClientManager;

  @ApiProperty({ type: ClientManager, nullable: true })
  decidedBy: ClientManager | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class FeeRevisionPage implements Page<FeeRevisionResponse> {
  @ApiProperty({ type: [FeeRevisionResponse] })
  items: FeeRevisionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The fee terms in force for a client on one day (T-895, D-337). `terms` is null when none applied yet. */
export class FeeInForceResponse {
  @ApiProperty({ type: String, format: 'date' })
  on: string;

  /** The revision the terms come from; null for a client that never had a dated revision. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  revisionId: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveTo: string | null;

  @ApiProperty({ type: FeeTermsBody, nullable: true })
  terms: FeeTermsBody | null;
}
