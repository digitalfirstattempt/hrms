import { ApiProperty } from '@nestjs/swagger';
import { PayrollPeople } from '../../cost-sheet/dto/payroll-people.response.js';

/** The money of one client, or of every client the filters match. All paise are integers. */
export class PayrollFundingFigures extends PayrollPeople {
  /** Net pay of the month's payslips in force, split over the days on each deployment (the cost sheet's rule, D-22508b). */
  @ApiProperty({ type: Number })
  netPayPaise: number;

  /** Employer contributions of the same payslips. */
  @ApiProperty({ type: Number })
  employerCostPaise: number;

  /** Net of the month's approved final settlements, each on its own deployment's client (D-22508b). */
  @ApiProperty({ type: Number })
  settlementNetPaise: number;

  /** What the month needs: net pay plus employer contributions plus settlements. */
  @ApiProperty({ type: Number })
  requiredPaise: number;

  /** Balance held TODAY on the client's advances (D-312), after offsets, refunds and forfeits; not as of the month. */
  @ApiProperty({ type: Number })
  advanceBalancePaise: number;

  /** Cash paid (payments, GST included, not TDS) plus advance applied to the issued staffing invoice of this work month. */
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

  /** Net pay and settlements already paid out to staff (the disbursement ledger, D-339). */
  @ApiProperty({ type: Number })
  disbursedPaise: number;

  /** Paid out above funds, never negative: the agency's own cash already out. */
  @ApiProperty({ type: Number })
  exposurePaise: number;

  /** Live promises for the month (T-1162): what the client has said it will pay, lapsed or not. */
  @ApiProperty({ type: Number })
  promisedPaise: number;

  /** The shortage that live promises due by the payout day (not lapsed) will cover, never above the shortage. */
  @ApiProperty({ type: Number })
  expectedPaise: number;

  /** The shortage no promise covers: the part to find, and what the alert is about. */
  @ApiProperty({ type: Number })
  uncoveredPaise: number;

  /** Clients with a shortage; on a row 0 or 1. On the totals it counts every client in scope, whatever `shortageOnly` says. */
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

  /** The earliest promised day not yet past (`YYYY-MM-DD`), null when none. */
  @ApiProperty({ type: String, nullable: true })
  nextPromiseOn: string | null;
}

/** One page of client rows. `totals` cover every client matching month, client and search, never the `shortageOnly` filter. */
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

  /** The day (`YYYY-MM-DD`) this month's salaries are paid out, the Owner's payout day of the next month (T-1162). */
  @ApiProperty({ type: String, example: '2026-11-07' })
  payoutOn: string;

  /** The Owner's alert window before the payout day, in days. */
  @ApiProperty()
  alertDays: number;
}
