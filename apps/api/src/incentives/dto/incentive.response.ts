import {
  DISBURSEMENT_STATES,
  INCENTIVE_PAID_VIAS,
  INCENTIVE_RULE_KINDS,
  INCENTIVE_STATUSES,
  PAYMENT_METHODS,
  VENDOR_EARNINGS_BUCKETS,
  type DisbursementState,
  type IncentivePaidVia,
  type IncentiveRuleKind,
  type IncentiveStatus,
  type Page,
  type PaymentMethod,
  type VendorEarningsBucket,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  INCENTIVE_JOINING_STATUSES,
  type IncentiveJoiningStatus,
} from '../incentive-joining-status.js';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The candidate whose joining earned a per-joining or percent incentive. */
export class IncentiveCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CAND-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The payslip that paid an incentive. */
export class IncentivePayslip {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `PAY-0001`. */
  @ApiProperty()
  code: number;

  /** How much of its net pay the bank has paid out: nothing, a part, or all (T-2563). */
  @ApiProperty({ enum: DISBURSEMENT_STATES })
  state: DisbursementState;

  /**
   * `YYYY-MM-DD`: the bank day that completed the payslip (T-2563); null until it is paid out in full, and for one with
   * nothing to pay out.
   */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  paidOn: string | null;
}

/**
 * One incentive (T-783, D-119): what a person earned under a rule, copied from the rule as it was
 * when raised. Every amount is integer paise. The fee it was worked out from is only sent to
 * the roles that may read fees (`canSeeRequirementFee`); for the rest it is null.
 */
export class IncentiveResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `INC-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  ruleName: string;

  @ApiProperty({ enum: INCENTIVE_RULE_KINDS })
  kind: IncentiveRuleKind;

  @ApiProperty({ type: () => PersonSummary })
  recipient: PersonSummary;

  /** The candidate behind it; null for a monthly slab. */
  @ApiProperty({ type: () => IncentiveCandidate, nullable: true })
  candidate: IncentiveCandidate | null;

  /** The joining date of the candidate behind it, `YYYY-MM-DD`; null for a monthly slab (T-2304). */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-03' })
  joiningDate: string | null;

  /** Where the placement stands: joined, active, dropped or replaced; null for a monthly slab (T-2304). */
  @ApiProperty({ enum: INCENTIVE_JOINING_STATUSES, nullable: true })
  joiningStatus: IncentiveJoiningStatus | null;

  /** The month it was earned in, `YYYY-MM`. */
  @ApiProperty({ example: '2026-11' })
  month: string;

  /** Percent rule: basis points of the fee. */
  @ApiProperty({ type: 'integer', nullable: true })
  basisPoints: number | null;

  /** Flat and slab rules: paise per joining. */
  @ApiProperty({ type: 'integer', nullable: true })
  ratePaise: number | null;

  /** The fee billed to the client, paise; null for a role that may not read fees and for a rule that is not a percent. */
  @ApiProperty({ type: 'integer', nullable: true })
  feePaise: number | null;

  /** Slab: the joinings counted in the month. */
  @ApiProperty({ type: 'integer', nullable: true })
  joiningCount: number | null;

  /**
   * 0 on a first row; 1, 2, ... on each slab top-up raised when a late joining lifts the tier (D-22464) and on the rest of
   * an incentive paid at the amount a drop cut it to (T-2544).
   */
  @ApiProperty({ type: 'integer' })
  topUpSeq: number;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** What it was before the client's drop payout rule cut it to `amountPaise` (T-2138); null when it is not cut. */
  @ApiProperty({ type: 'integer', nullable: true })
  amountBeforeDropPaise: number | null;

  /** `YYYY-MM-DD`: the joining date plus the client's billing days. */
  @ApiProperty({ example: '2026-12-03' })
  dueOn: string;

  /**
   * Where it stands by the rule of My incentives' figures and of Lineups (T-2563, D-22508c): EXPECTED until the client has
   * paid, when `dueOn` is only the day by the terms; HELD on hold; then DUE, OVERDUE or RECEIVED. Null once rejected,
   * cancelled or lapsed.
   */
  @ApiProperty({ enum: VENDOR_EARNINGS_BUCKETS, nullable: true })
  payoutBucket: VendorEarningsBucket | null;

  /** `YYYY-MM-DD`: the client receipt day a receipts-basis row releases, due that day + 7 (T-2333); null on other rows. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  receiptOn: string | null;

  @ApiProperty({ enum: INCENTIVE_STATUSES })
  status: IncentiveStatus;

  /** True while a drop holds it (T-1748): it cannot be approved or paid until a replacement joins. */
  @ApiProperty()
  onHold: boolean;

  /** Why it is held; null when it is not. */
  @ApiProperty({ type: String, nullable: true })
  holdReason: string | null;

  @ApiProperty({ type: () => PersonSummary, nullable: true })
  approvedBy: PersonSummary | null;

  /** Why it was rejected, cancelled or lapsed. */
  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ enum: INCENTIVE_PAID_VIAS, nullable: true })
  paidVia: IncentivePaidVia | null;

  /** `YYYY-MM-DD`; set when paid by hand. One paid through payroll has `payslip.paidOn`. */
  @ApiProperty({ type: String, nullable: true })
  paidOn: string | null;

  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true })
  method: PaymentMethod | null;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: () => IncentivePayslip, nullable: true })
  payslip: IncentivePayslip | null;

  @ApiProperty()
  createdAt: string;
}

/** What a list matches in each open state, integer paise (rejected, cancelled and lapsed ones count in none). */
export class IncentiveTotals {
  @ApiProperty({ type: 'integer' })
  pendingCount: number;

  @ApiProperty({ type: 'integer' })
  pendingPaise: number;

  @ApiProperty({ type: 'integer' })
  approvedCount: number;

  @ApiProperty({ type: 'integer' })
  approvedPaise: number;

  @ApiProperty({ type: 'integer' })
  paidCount: number;

  @ApiProperty({ type: 'integer' })
  paidPaise: number;
}

export class IncentivePage implements Page<IncentiveResponse> {
  @ApiProperty({ type: () => [IncentiveResponse] })
  items: IncentiveResponse[];

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;

  /** Over every match, not only this page. */
  @ApiProperty({ type: () => IncentiveTotals })
  totals: IncentiveTotals;
}

/** What `POST /incentives/refresh` did. */
export class IncentiveRefreshResponse {
  /** New incentives raised. */
  @ApiProperty({ type: 'integer' })
  raised: number;

  /** Joinings a percent rule could not price because neither the job nor the client has a fee. */
  @ApiProperty({ type: 'integer' })
  noFee: number;
}
