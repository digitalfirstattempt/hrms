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

  /** First Attempt still owes vendors: the Vendor payments tab's due total (payouts in status DUE). */
  @ApiProperty()
  vendorPayoutsDuePaise: number;

  /** `clientOutstandingPaise` + `vendorPayoutsDuePaise`. */
  @ApiProperty()
  totalPendingPaise: number;
}
