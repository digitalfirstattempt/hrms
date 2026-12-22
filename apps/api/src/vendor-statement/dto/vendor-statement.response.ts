import {
  VENDOR_STATEMENT_LINE_KINDS,
  type Page,
  type VendorStatementLineKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { VendorPayoutCandidate } from '../../vendor-payouts/dto/vendor-payout.response.js';

/** One line of the statement. Money is integer paise; a deduction or a payment is negative. */
export class VendorStatementLine {
  /** Stable per line, `<kind>:<source id>`. */
  @ApiProperty()
  key: string;

  /** The India business day, `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-11-03' })
  date: string;

  @ApiProperty({ enum: VENDOR_STATEMENT_LINE_KINDS })
  kind: VendorStatementLineKind;

  @ApiProperty({ type: VendorPayoutCandidate, nullable: true })
  candidate: VendorPayoutCandidate | null;

  /** The human code of the payout (`VPY-0001`) for a money line, or of the ticket (`VTK-0001`) for a ticket; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true })
  code: number | null;

  /** A short note: the requirement for a submission, the payment reference, the cancel reason or the ticket subject. */
  @ApiProperty({ type: String, nullable: true })
  detail: string | null;

  /** Null for a line that moves no money. */
  @ApiProperty({ type: 'integer', nullable: true })
  amountPaise: number | null;

  /** What is owed to the vendor after this line (opening balance plus every money line up to here). */
  @ApiProperty({ type: 'integer' })
  balancePaise: number;
}

/** Over every line in the range, not just the page. */
export class VendorStatementTotals {
  @ApiProperty({ type: 'integer' })
  submissionsCount: number;

  @ApiProperty({ type: 'integer' })
  joiningsCount: number;

  @ApiProperty({ type: 'integer' })
  ticketsCount: number;

  /** Balance owed at the start of the range. */
  @ApiProperty({ type: 'integer' })
  openingPaise: number;

  /** Commission raised in the range, plus additions made to payouts. */
  @ApiProperty({ type: 'integer' })
  earningsPaise: number;

  /** Cancelled payouts, deductions from payouts, claw-backs less what was recovered, and TDS withheld in the range, as a positive sum. */
  @ApiProperty({ type: 'integer' })
  deductionsPaise: number;

  /** Paid out in the range, net of TDS, as a positive sum. */
  @ApiProperty({ type: 'integer' })
  paidPaise: number;

  /** Balance owed at the end of the range: opening + earnings - deductions - paid. */
  @ApiProperty({ type: 'integer' })
  closingPaise: number;

  /**
   * Claw-backs decided and not recovered yet at the end of the range, already taken off `closingPaise` (T-2508): the
   * unpaid payouts then are `closingPaise` plus this, which is why Owed can be less than Unpaid on Payments.
   */
  @ApiProperty({ type: 'integer' })
  openClawbackPaise: number;
}

export class VendorStatementVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/**
 * What the vendor is expected to earn from placements still at Selected (the payout forecast,
 * D-216): as of today whatever the range, not payable and not part of any balance.
 */
export class VendorStatementForecast {
  @ApiProperty({ type: 'integer' })
  count: number;

  /** Sum of the priced placements, integer paise. */
  @ApiProperty({ type: 'integer' })
  expectedPaise: number;

  /** Placements with no CTC yet, so no amount. */
  @ApiProperty({ type: 'integer' })
  unpricedCount: number;
}

export class VendorStatementPage implements Page<VendorStatementLine> {
  @ApiProperty({ type: [VendorStatementLine] })
  items: VendorStatementLine[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: VendorStatementVendor })
  vendor: VendorStatementVendor;

  @ApiProperty({ type: String, nullable: true })
  from: string | null;

  @ApiProperty({ type: String, nullable: true })
  to: string | null;

  @ApiProperty({ type: VendorStatementTotals })
  totals: VendorStatementTotals;

  @ApiProperty({ type: VendorStatementForecast })
  forecast: VendorStatementForecast;
}
