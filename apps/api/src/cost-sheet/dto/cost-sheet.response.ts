import { ApiProperty } from '@nestjs/swagger';

/** The money and counts of one group of deployed people. All paise are integers; `adjustmentsPaise` may be negative. */
export class CostSheetFigures {
  /** People whose main deployment falls in the group. */
  @ApiProperty()
  headcount: number;

  /** Of those, how many have a live monthly payslip. Costs cover only these. */
  @ApiProperty()
  payslipCount: number;

  /** Deployments of the group whose month timesheet is client approved. */
  @ApiProperty()
  approvedTimesheets: number;

  /** Salary paid for the month (payslip gross). */
  @ApiProperty({ type: Number })
  grossPaise: number;

  /** Allowances and other earning lines, without incentives. */
  @ApiProperty({ type: Number })
  benefitsPaise: number;

  /** Approved incentives paid, less pay taken off for unpaid leave. */
  @ApiProperty({ type: Number })
  adjustmentsPaise: number;

  @ApiProperty({ type: Number })
  employerContributionsPaise: number;

  /** Gross + benefits + adjustments + employer contributions. */
  @ApiProperty({ type: Number })
  totalCostPaise: number;
}

export class CostSheetRow extends CostSheetFigures {
  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty()
  clientCode: number;

  @ApiProperty()
  site: string;
}

/** One page of client and site rows, plus the totals over every row the caller can see. */
export class CostSheetPage {
  @ApiProperty({ type: [CostSheetRow] })
  items: CostSheetRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty({ type: CostSheetFigures })
  totals: CostSheetFigures;
}
