import { ApiProperty } from '@nestjs/swagger';

/** The money and counts of one client, or of every client the filters match. All paise are integers. */
export class PayrollProfitabilityFigures {
  /** People whose main deployment of the month is at the client (D-316). */
  @ApiProperty()
  headcount: number;

  /** Of those, how many have a live monthly payslip. Cost covers only these. */
  @ApiProperty()
  payslipCount: number;

  /** Subtotals (before GST) of the issued staffing invoices billed for the month. */
  @ApiProperty({ type: Number })
  invoicedPaise: number;

  /** Approved write-offs on those invoices, GST share taken out. */
  @ApiProperty({ type: Number })
  writtenOffPaise: number;

  /** Debit notes less credit notes (taxable value) on those invoices; negative when credits exceed debits. */
  @ApiProperty({ type: Number })
  noteAdjustmentPaise: number;

  /** The fee the terms promised for the month (service fee, committed head count and minimum top-up), as priced on the terms in force on the month when the invoice was raised; 0 until a staffing invoice exists. */
  @ApiProperty({ type: Number })
  expectedFeePaise: number;

  /** Invoiced plus notes less written off. */
  @ApiProperty({ type: Number })
  revenuePaise: number;

  /** Salary, benefits and adjustments of the month's payslips (the cost sheet's total less employer contributions). */
  @ApiProperty({ type: Number })
  payrollCostPaise: number;

  @ApiProperty({ type: Number })
  employerCostPaise: number;

  /** What the month's billed overtime, incentives and reimbursements cost (T-1202): the cost on their invoice lines. Their billed amount is already in revenue. */
  @ApiProperty({ type: Number })
  extrasCostPaise: number;

  /** What those extras were billed above their cost (the markup): the margin they add. */
  @ApiProperty({ type: Number })
  extrasMarkupPaise: number;

  /** Revenue less payroll cost less employer cost less extras cost. May be negative. */
  @ApiProperty({ type: Number })
  feeMarginPaise: number;

  /** Margin in basis points, `null` when revenue is zero or less. */
  @ApiProperty({ type: Number, nullable: true })
  marginBasisPoints: number | null;

  /** Total of the month's issued invoices not yet settled by payments or TDS. */
  @ApiProperty({ type: Number })
  outstandingPaise: number;
}

export class PayrollProfitabilityRow extends PayrollProfitabilityFigures {
  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty()
  clientCode: number;

  /** The client's sites with a deployed person this month, comma separated. */
  @ApiProperty()
  sites: string;

  @ApiProperty()
  siteCount: number;

  /** Set only when listed by site (T-1035): the site's name, `No site` for people deployed with none, and '' for revenue that no site line carries (minimum top-ups, adjustments, a retainer). Null per client. */
  @ApiProperty({ type: String, nullable: true })
  site: string | null;
}

/** One page of client rows, plus the totals over every client the filters match. */
export class PayrollProfitabilityPage {
  @ApiProperty({ type: [PayrollProfitabilityRow] })
  items: PayrollProfitabilityRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty({ type: PayrollProfitabilityFigures })
  totals: PayrollProfitabilityFigures;
}
