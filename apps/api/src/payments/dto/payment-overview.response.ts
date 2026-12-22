import { ApiProperty } from '@nestjs/swagger';

/**
 * The pending money on the Payments page, split by who owes whom (T-778, D-103), as integer
 * paise over the caller's data scope. Both parts are the totals their own tab shows with no
 * filter; `totalPendingPaise` is their sum.
 */
export class PaymentOverviewResponse {
  /** Clients still owe the agency: the Outstanding tab's total (issued invoices, settled below total). */
  @ApiProperty()
  clientOutstandingPaise: number;

  /** Invoices with standing OPEN (issued, nothing settled, not yet due): how many, T-2314, FLOW-050. Counts and amounts use `standingWhere` over the caller's scope, as `GET /invoices?standing=`. */
  @ApiProperty()
  clientPendingCount: number;

  /** What is still owed on them (their totals). */
  @ApiProperty()
  clientPendingPaise: number;

  /** Invoices with standing PART_PAID (some settled, not yet due). */
  @ApiProperty()
  clientPartialCount: number;

  /** What is still owed on part-paid invoices. T-2311. */
  @ApiProperty()
  clientPartialPaise: number;

  /** Invoices with standing PAID (settled in full). */
  @ApiProperty()
  clientPaidCount: number;

  /** Their invoiced totals. */
  @ApiProperty()
  clientPaidPaise: number;

  /** Invoices with standing OVERDUE (something owed, due date before today). */
  @ApiProperty()
  clientOverdueCount: number;

  /** What is still owed on overdue invoices. */
  @ApiProperty()
  clientOverduePaise: number;

  /** Settled so far on issued invoices: cash, TDS, credit notes, write-offs and deposit offsets. */
  @ApiProperty()
  clientReceivedPaise: number;

  /** Payments in force, the unfiltered payments list's count. T-2507. */
  @ApiProperty()
  clientPaymentCount: number;

  /** Cash of those payments (no TDS, write-off or credit note), the list's `totalAmountPaise`. T-2507. */
  @ApiProperty()
  clientPaymentPaise: number;

  /** The agency still owes vendors: the Vendor payments tab's due total (payouts in status DUE). */
  @ApiProperty()
  vendorPayoutsDuePaise: number;

  /** `clientOutstandingPaise` + `vendorPayoutsDuePaise`. */
  @ApiProperty()
  totalPendingPaise: number;

  /** Payouts not paid in full, the count behind `vendorPayoutsDuePaise` (T-2508): expected + due + overdue + held. */
  @ApiProperty()
  payoutUnpaidCount: number;

  /** Payouts not approved yet, eligible or not: `DUE`, not approved, not held (T-2311, FLOW-050). Over the caller's payout scope. */
  @ApiProperty()
  payoutPendingApprovalCount: number;

  /** Payouts whose status is Expected (T-2508): they wait for the client, their replacement period or a review. */
  @ApiProperty()
  payoutExpectedCount: number;

  /** Payouts whose status is Due (`payoutStanding`, T-2507c): a released part is unpaid and not late. */
  @ApiProperty()
  payoutDueCount: number;

  /** Payouts whose status is Overdue (`payoutStanding`, T-2507c): a released part is unpaid past its due day. */
  @ApiProperty()
  payoutOverdueCount: number;

  /** Unpaid payouts on hold (T-2508). */
  @ApiProperty()
  payoutHeldCount: number;

  /** Payouts paid out (`PAID`). */
  @ApiProperty()
  payoutReleasedCount: number;
}
