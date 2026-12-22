import { ApiProperty } from '@nestjs/swagger';
import { PayrollPeople } from './payroll-people.response.js';

/** The money and counts of one group of deployed people. All paise are integers; `adjustmentsPaise` may be negative. */
export class CostSheetFigures extends PayrollPeople {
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

  /** What the approved final settlements of the month's leavers here cost: their pay before deductions and TDS (D-22508b). */
  @ApiProperty({ type: Number })
  settlementPaise: number;

  /** Gross + benefits + adjustments + employer contributions + settlements. */
  @ApiProperty({ type: Number })
  totalCostPaise: number;

  /** Cost of the weekly payslips of the people here. Not in `totalCostPaise`: the sheet is of monthly pay (D-315). */
  @ApiProperty({ type: Number })
  weeklyPaise: number;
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

/** Payslips of the month that no deployed day carries: people deployed nowhere. They belong to no client. */
export class CostSheetUndeployed {
  @ApiProperty()
  people: number;

  /** Their gross, earnings and employer contributions less unpaid leave, weekly payslips included. */
  @ApiProperty({ type: Number })
  costPaise: number;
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

  /** Pay of the month the sheet leaves out because the person is deployed nowhere. Null for a Manager and while a client or search narrows the sheet. */
  @ApiProperty({ type: CostSheetUndeployed, nullable: true })
  undeployed: CostSheetUndeployed | null;
}
