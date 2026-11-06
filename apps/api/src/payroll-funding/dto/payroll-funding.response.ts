import { ApiProperty } from '@nestjs/swagger';

/** The money of one client, or of every client the filters match. All paise are integers. */
export class PayrollFundingFigures {
  /** People whose main deployment of the month is at the client (D-316). */
  @ApiProperty()
  headcount: number;

  /** Of those, how many have a live monthly payslip. The need covers only these. */
  @ApiProperty()
  payslipCount: number;

  /** Net pay of the month's payslips in force. */
  @ApiProperty({ type: Number })
  netPayPaise: number;

  /** Employer contributions of the same payslips. */
  @ApiProperty({ type: Number })
  employerCostPaise: number;

  /** What the month needs: net pay plus employer contributions. */
  @ApiProperty({ type: Number })
  requiredPaise: number;

  /** Balance held today on the client's advances (D-312), after offsets, refunds and forfeits. */
  @ApiProperty({ type: Number })
  advanceBalancePaise: number;

  /** Already received on the issued invoices dated in the month (payments, TDS and offsets). */
  @ApiProperty({ type: Number })
  prefundedPaise: number;

  /** Advance balance plus prefunded. */
  @ApiProperty({ type: Number })
  fundsPaise: number;

  /** Required above funds, never negative: what the agency must find. */
  @ApiProperty({ type: Number })
  shortagePaise: number;

  /** Funds above required, never negative. */
  @ApiProperty({ type: Number })
  surplusPaise: number;

  /** Net pay already paid out to staff (the disbursement ledger, D-339). */
  @ApiProperty({ type: Number })
  disbursedPaise: number;

  /** Paid out above funds, never negative: the agency's own cash already out. */
  @ApiProperty({ type: Number })
  exposurePaise: number;

  /** How many clients have a shortage. Meaningful on the totals. */
  @ApiProperty()
  shortClients: number;
}

export class PayrollFundingRow extends PayrollFundingFigures {
  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty()
  clientCode: number;
}

/** One page of client rows, plus the totals over every client the filters match. */
export class PayrollFundingPage {
  @ApiProperty({ type: [PayrollFundingRow] })
  items: PayrollFundingRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty({ type: PayrollFundingFigures })
  totals: PayrollFundingFigures;
}
