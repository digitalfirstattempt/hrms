import { ApiProperty } from '@nestjs/swagger';

/** The people behind a row of the cost sheet, the profitability or the funding report. A person counts once per row and once in the totals. */
export class PayrollPeople {
  /** People with a working day of the month here. Someone who moved between clients counts at each. */
  @ApiProperty()
  headcount: number;

  /** Of those, how many have a monthly payslip that pays days here. */
  @ApiProperty()
  payslipCount: number;

  /** Of those, how many have an approved final settlement of a deployment here for the month (D-22508b). */
  @ApiProperty()
  settlementCount: number;

  /** Of those, how many are paid weekly. Weekly payslips are not in the money of these reports (D-315). */
  @ApiProperty()
  weeklyCount: number;

  /** Of those, how many have no payslip (monthly or weekly) and no approved settlement anywhere for the month yet. */
  @ApiProperty()
  unpaidCount: number;
}
