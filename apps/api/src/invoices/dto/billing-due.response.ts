import { MATURITY_STATUSES, type MaturityStatus, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  BillableCandidate,
  BillableClient,
  BillableRequirement,
} from './billable-joining.response.js';
import {
  FEE_BASES,
  FEE_INPUTS,
  type FeeBasis,
  type FeeInput,
} from '../expected-invoice.js';

/** What a Joined placement is expected to bill (T-1736, FLOW-039, D-1737): amount before GST, the day to invoice, the payment due day and the replacement period. */
export class ExpectedInvoiceResponse {
  /** The fee the invoice is expected to carry, before GST. Null when no fee is agreed. */
  @ApiProperty({ type: Number, nullable: true })
  amountPaise: number | null;

  /**
   * Where the amount comes from: the JD's percent of the fee base, the JD's own flat fee, the client's sourcing fee
   * (a Payroll Staffing client, T-2053), the client's percent of the fee base, CTC slab or milestone total (T-1797), or
   * the client's flat fee.
   */
  @ApiProperty({ enum: FEE_BASES, nullable: true })
  basis: FeeBasis | null;

  /** The joining value the fee is worked out from when it is not entered yet, so there is no amount (T-1797). */
  @ApiProperty({ enum: FEE_INPUTS, nullable: true })
  missing: FeeInput | null;

  /** The day the invoice can be raised (the maturity day), `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  invoiceOn: string;

  /** The day payment is expected: the invoice day plus the client's credit days (else the default due days). */
  @ApiProperty({ type: String, format: 'date' })
  dueOn: string;

  /** Days from today (India) to `dueOn`: negative = overdue. */
  @ApiProperty({ type: 'integer' })
  daysToDue: number;

  /** Last day of the replacement period (joining date plus the JD's replacement days); null when the JD has none. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  replacementEndsOn: string | null;

  /** True while today is on or before `replacementEndsOn`. */
  @ApiProperty()
  replacementOpen: boolean;

  /** The day the invoice-due reminder is raised: the due day, or the day after the replacement period ends when later (T-2310, D-22310). */
  @ApiProperty({ type: String, format: 'date' })
  reminderOn: string;

  /** True while an open replacement period holds the reminder back. Raising the invoice by hand stays allowed. */
  @ApiProperty()
  reminderHeld: boolean;
}

/**
 * A joined candidate still to be billed (T-802, D-137): when the placement matures (joining date +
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

  @ApiProperty({ type: ExpectedInvoiceResponse })
  expected: ExpectedInvoiceResponse;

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

  /** How many of `dueCount` cannot be invoiced yet (their row has a `blockedReason`, T-2508); null when too many are due to check. */
  @ApiProperty({ type: 'integer', minimum: 0, nullable: true })
  blockedCount: number | null;

  /**
   * Selected candidates ready to bill, of clients billed per selection, over the same filters (T-2508). They are on the
   * raise sheet, not in this list: `dueCount` plus this is the dashboard's "Invoices to raise".
   */
  @ApiProperty({ type: 'integer', minimum: 0 })
  selectionCount: number;
}
