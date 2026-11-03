import {
  VENDOR_PAYOUT_KINDS,
  type Page,
  type VendorPayoutKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  VendorPayoutCandidate,
  VendorPayoutVendor,
} from './vendor-payout.response.js';

/**
 * One placement a vendor may be paid for once it joins (T-891, F-158, D-216): a candidate the vendor
 * sent who is selected, with the vendor's current terms. Nothing here is owed or payable.
 */
export class PayoutForecastItem {
  /** The submission (the placement), not a payout: no payout exists until the candidate joins. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: VendorPayoutVendor })
  vendor: VendorPayoutVendor;

  @ApiProperty({ type: VendorPayoutCandidate })
  candidate: VendorPayoutCandidate;

  /** The vendor's current terms, not yet copied onto a payout. */
  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS })
  kind: VendorPayoutKind;

  @ApiProperty({ type: 'integer', nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  flatPaise: number | null;

  /** The offered annual CTC on the scheduled joining, in paise; null until entered. */
  @ApiProperty({ type: 'integer', nullable: true })
  ctcPaise: number | null;

  /** Expected commission, integer paise; null for a percent payout whose CTC is not known yet. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedPaise: number | null;

  /** The scheduled joining date, `YYYY-MM-DD`; null until a joining is scheduled. */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-03' })
  joiningDate: string | null;

  /** Joining date plus the vendor's payout days, `YYYY-MM-DD`; null while there is no joining date. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  expectedDueOn: string | null;
}

/** What the forecast adds up to over every placement the filters match, not just the page. */
export class PayoutForecastTotals {
  /** Placements in the forecast. */
  @ApiProperty({ type: 'integer' })
  count: number;

  /** Sum of the known expected commissions, integer paise. */
  @ApiProperty({ type: 'integer' })
  expectedPaise: number;

  /** Placements with no amount yet (a percent payout without a CTC); not in the sum. */
  @ApiProperty({ type: 'integer' })
  unpricedCount: number;

  /** The earliest expected due day, `YYYY-MM-DD`; null when no placement has a joining date. */
  @ApiProperty({ type: String, nullable: true })
  nextDueOn: string | null;
}

export class PayoutForecastPage implements Page<PayoutForecastItem> {
  @ApiProperty({ type: [PayoutForecastItem] })
  items: PayoutForecastItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: PayoutForecastTotals })
  totals: PayoutForecastTotals;

  /** `VENDOR_PAYOUT_FORECAST_NOTE`: the forecast is not yet payable. */
  @ApiProperty()
  note: string;
}
