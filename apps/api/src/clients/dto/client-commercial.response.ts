import {
  CLIENT_COMMERCIAL_MODELS,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type Page,
  type StaffingFeeBase,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { StaffingSiteRateResponse } from '../../invoices/dto/invoice.response.js';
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

  /** FLAT, MILESTONE, PER_HEAD and RETAINER: the amount in paise (D-012's `clients.feePaise`). */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  /** PERCENT_OF_CTC: the share of annual CTC; MARKUP and COST_PLUS: the share of the base, in basis points. */
  @ApiProperty({ type: Number, nullable: true })
  feeBasisPoints: number | null;

  /** Floor in paise for a percentage fee. */
  @ApiProperty({ type: Number, nullable: true })
  minFeePaise: number | null;

  @ApiProperty({ enum: STAFFING_FEE_BASES, nullable: true })
  feeBase: StaffingFeeBase | null;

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

  @ApiProperty({ enum: STAFFING_FEE_BASES, nullable: true })
  feeBase: StaffingFeeBase | null;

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

/** What the saved staffing terms charge for one month of the client's deployed people (T-894, D-306). */
export class ClientStaffingQuoteResponse {
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  /** The fee revision the month was priced on (D-337); null for a client with no dated revision. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  revisionId: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;

  /** People deployed to the client on any day of the month, not on hold. */
  @ApiProperty()
  headcount: number;

  /** Person-days at the client over the days of the month: a person moved mid-month counts for part (T-997). */
  @ApiProperty({ type: Number })
  headcountEquivalent: number;

  /** Of those, how many have a payslip for the month. Costs cover only these. */
  @ApiProperty()
  payslipCount: number;

  @ApiProperty({ type: Number })
  grossPaise: number;

  @ApiProperty({ type: Number })
  employerContributionsPaise: number;

  /** The base the percentage was taken of; 0 for PER_HEAD and RETAINER. */
  @ApiProperty({ type: Number })
  basePaise: number;

  @ApiProperty({ type: Number })
  feePaise: number;

  @ApiProperty({ type: Number })
  passThroughPaise: number;

  /** The minimum billing that applied (after any exception for the month); null when the terms take none. */
  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;

  /** Set when saved minimum figures exist but cannot apply under this month's fee model. */
  @ApiProperty({ type: String, nullable: true })
  minimumWarning: string | null;

  /** PER_HEAD: people short of the commitment and what they bill at the rate. Included in `totalPaise`. */
  @ApiProperty()
  commitmentHeads: number;

  @ApiProperty()
  commitmentPaise: number;

  /** What the fee fell short of the monthly minimum by. Included in `totalPaise`. */
  @ApiProperty()
  minimumTopUpPaise: number;

  /** The retainer netted off the minimum monthly charge in `minimumTopUpPaise` (T-1907); 0 when none. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  retainerPaise: number;

  /** `feePaise + passThroughPaise` plus the commitment and the top-up. */
  @ApiProperty({ type: Number })
  totalPaise: number;

  /**
   * The sites whose people were priced at the site's own rate in force for the month instead of the contract price,
   * as the staffing invoice does (T-2111, D-2382); empty when none.
   */
  @ApiProperty({ type: [StaffingSiteRateResponse] })
  siteRates: StaffingSiteRateResponse[];
}
