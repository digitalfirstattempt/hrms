import { ApiProperty } from '@nestjs/swagger';

/**
 * The pending money on the Payments page, split by who owes whom (T-778, D-103), as integer
 * paise over the caller's data scope. Both parts are the totals their own tab shows with no
 * filter; `totalPendingPaise` is their sum.
 */
export class PaymentOverviewResponse {
  /** Clients still owe First Attempt: the Outstanding tab's total (issued invoices, settled below total). */
  @ApiProperty()
  clientOutstandingPaise: number;

  /** Of that, what is still owed on part-paid invoices (some settled, not yet due), T-2311, FLOW-050. */
  @ApiProperty()
  clientPartialPaise: number;

  /** Of that, what is still owed on invoices past their due date. */
  @ApiProperty()
  clientOverduePaise: number;

  /** Received so far on issued invoices (cash plus TDS settled), whether or not they are fully paid. */
  @ApiProperty()
  clientReceivedPaise: number;

  /** First Attempt still owes vendors: the Vendor payments tab's due total (payouts in status DUE). */
  @ApiProperty()
  vendorPayoutsDuePaise: number;

  /** `clientOutstandingPaise` + `vendorPayoutsDuePaise`. */
  @ApiProperty()
  totalPendingPaise: number;

  /** Payouts waiting for approval: `DUE`, not approved, not held (T-2311, FLOW-050). Over the caller's payout scope. */
  @ApiProperty()
  payoutPendingApprovalCount: number;

  /** Payouts `DUE` whose due day is today or later, not held. */
  @ApiProperty()
  payoutDueCount: number;

  /** Payouts `DUE` past their due day, not held. */
  @ApiProperty()
  payoutOverdueCount: number;

  /** Payouts paid out (`PAID`). */
  @ApiProperty()
  payoutReleasedCount: number;
}
