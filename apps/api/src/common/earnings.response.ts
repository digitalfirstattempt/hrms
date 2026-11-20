import { ApiProperty } from '@nestjs/swagger';

/**
 * One person's or one vendor's own money, tied to the client's receipts (T-2155, Excel FLOW-049, D-22155c). The five
 * buckets never overlap: every live payout or incentive is counted once, in integer paise. Expected = owed but the
 * client has not paid for it yet; received = paid out to you; due = the client paid, you are not paid yet and its due
 * day has not passed; overdue = the same once the due day passed; held = on hold (a drop or a manager's hold).
 */
export class EarningsSummaryResponse {
  @ApiProperty({ description: 'Owed, waiting on the client paying.' })
  expectedPaise: number;

  @ApiProperty({ description: 'Already paid out.' })
  receivedPaise: number;

  @ApiProperty({ description: 'The client paid; due and not yet late.' })
  duePaise: number;

  @ApiProperty({ description: 'The client paid; the due day has passed.' })
  overduePaise: number;

  @ApiProperty({ description: 'On hold and not paid.' })
  heldPaise: number;

  /** The India day the buckets were worked out for, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  asOf: string;
}
