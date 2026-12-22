import {
  PAYMENT_TERMS_SOURCES,
  type PaymentTermsSource,
  CLIENT_COMMERCIAL_MODELS,
  CLIENT_FEE_CTC_BASES,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type ClientFeeCtcBasis,
  type StaffingFeeBase,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The days after the invoice date an invoice falls due and whose they are, as billing works them out (T-2508). */
export class PaymentTermsResponse {
  @ApiProperty({ type: 'integer' })
  days: number;

  @ApiProperty({ enum: PAYMENT_TERMS_SOURCES })
  source: PaymentTermsSource;
}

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

/** Fee terms: the model and its numbers (T-893, D-267). */
export class CommercialTermsBody {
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
}

/** The agreement that prices a client. */
export class BillingAgreement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

/** The fee terms billing uses today (T-2507): the active agreement's when it has fee terms (D-2020), else the client's own. */
export class BillingTermsResponse extends CommercialTermsBody {
  /** What a percentage is taken of; null = the annual CTC. */
  @ApiProperty({ enum: CLIENT_FEE_CTC_BASES, nullable: true })
  feeCtcBasis: ClientFeeCtcBasis | null;

  /** The active agreement the terms come from; null = the client's own terms. */
  @ApiProperty({ type: BillingAgreement, nullable: true })
  agreement: BillingAgreement | null;
}
