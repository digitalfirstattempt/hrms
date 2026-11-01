import { MATURITY_STATUSES, type MaturityStatus, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  BillableCandidate,
  BillableClient,
  BillableRequirement,
} from './billable-joining.response.js';

/**
 * A joined candidate still to be billed (T-802, D-TBD): when the placement matures (joining date +
 * the billing days it was scheduled under) and whether that day has come. Per-joining clients only;
 * a per-selection client is billed from the selection day and appears on the billable list.
 */
export class BillingDueResponse {
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  joiningDate: string;

  /** The billing days the joining holds: the client's when it was scheduled. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  billingDays: number;

  /** Joining date + billing days, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  maturesOn: string;

  @ApiProperty({ enum: MATURITY_STATUSES })
  status: MaturityStatus;

  /** Days from today (India) to `maturesOn`: positive = days left, 0 = today, negative = days past. */
  @ApiProperty({ type: 'integer' })
  daysToMaturity: number;

  @ApiProperty({ type: BillableCandidate })
  candidate: BillableCandidate;

  @ApiProperty({ type: BillableRequirement })
  requirement: BillableRequirement;

  @ApiProperty({ type: BillableClient })
  client: BillableClient;

  /** The fee an invoice would bill: the requirement's own, else the client's. Null when none is agreed. */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  /** Why it cannot be invoiced once due (no fee agreed, client has no GSTIN), or null. */
  @ApiProperty({ type: String, nullable: true })
  blockedReason: string | null;
}

export class BillingDuePage implements Page<BillingDueResponse> {
  @ApiProperty({ type: [BillingDueResponse] })
  items: BillingDueResponse[];

  /** Placements matching the filters, including the status filter. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Placements due now over the same client and search filters, whatever the status filter. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  dueCount: number;

  /** Placements not yet matured, over the same filters. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  upcomingCount: number;
}
