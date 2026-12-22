import { ApiProperty } from '@nestjs/swagger';

/**
 * One person's or one vendor's own money, tied to the client's receipts (T-2155, Excel FLOW-049, D-22155c). The five
 * buckets never overlap: every live payout or incentive is counted once, in integer paise. Expected = owed but the
 * client has not paid for it yet, or a vendor payout inside its replacement period or under review (T-2508); received = paid out to you; due = the client paid, you are not paid yet and its due
 * day has not passed; overdue = the same once the due day passed; held = on hold (a drop or a manager's hold).
 */
export class EarningsSummaryResponse {
  @ApiProperty({
    description:
      'Owed, not due yet: waits for the client, or for the replacement period.',
  })
  expectedPaise: number;

  @ApiProperty({ description: 'Already paid out.' })
  receivedPaise: number;

  @ApiProperty({ description: 'The client paid; due and not yet late.' })
  duePaise: number;

  @ApiProperty({ description: 'The client paid; the due day has passed.' })
  overduePaise: number;

  @ApiProperty({ description: 'On hold and not paid.' })
  heldPaise: number;

  /**
   * Net approved adjustments (T-2304, FLOW-049, D-22304): signed paise, negative when money was taken back. It is shown
   * beside the five buckets and is not one of them. For a vendor: the signed adjustments on its live payouts plus any
   * approved clawback not yet recovered. For a recruiter: minus the incentives cancelled after approval.
   */
  @ApiProperty({
    description: 'Net approved adjustments, clawbacks and liabilities; signed.',
  })
  adjustedPaise: number;

  /** The India day the buckets were worked out for, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  asOf: string;
}
