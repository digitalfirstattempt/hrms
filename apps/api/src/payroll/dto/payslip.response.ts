import {
  DEDUCTION_KINDS,
  EARNING_KINDS,
  EMPLOYER_CONTRIBUTION_KINDS,
  EMPLOYEE_TYPES,
  PAYMENT_FREQUENCIES,
  ROLES,
  WAGE_BASES,
  WAGE_CEILING_RULES,
  type DeductionKind,
  type EarningKind,
  type EmployerContributionKind,
  type EmployeeType,
  type Page,
  type PaymentFrequency,
  type Role,
  type WageBase,
  type WageCeilingRule,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The employee a payslip pays, with the profile fields printed on it. */
export class PayslipEmployee {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  @ApiProperty({ type: String, nullable: true })
  department: string | null;

  @ApiProperty({ enum: EMPLOYEE_TYPES })
  employeeType: EmployeeType;

  @ApiProperty({ enum: PAYMENT_FREQUENCIES })
  paymentFrequency: PaymentFrequency;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;
}

/**
 * A void's audit row (T-507, D-030): which payslip, who voided it, when and why. The body of
 * `POST /payslips/:id/void`, and `replaces` on the payslip a later run wrote in its place.
 */
export class PayslipVoidResponse {
  /** The voided payslip, shown as PAY-0001. */
  @ApiProperty()
  code: number;

  /** The month it paid for, `YYYY-MM`. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** The Monday of the week it paid for, `YYYY-MM-DD`, when it was a weekly payslip (T-506); null otherwise. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  weekStart: string | null;

  /** The voided payslip's gross pay, integer paise. */
  @ApiProperty()
  grossPaise: number;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  voidedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  voidedAt: string;
}

/**
 * One deduction on a payslip (T-505, D-077): the component's name, kind, rate and cap as they were
 * when the payslip was written, and the amount worked out then. A later edit of the component
 * does not change it.
 */
export class PayslipDeductionResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: DEDUCTION_KINDS })
  kind: DeductionKind;

  /** Basis points for PERCENT_OF_GROSS (1250 = 12.5%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** What was taken off, integer paise, more than 0. */
  @ApiProperty()
  amountPaise: number;

  /** True for the one line that is the person's TDS (T-751, D-134): it has no rate, `value` is its amount. */
  @ApiProperty()
  tds: boolean;
}

/**
 * One earning (incentive, allowance) on a payslip (T-750, D-083): the component's name, kind, rate and cap as they
 * were when the payslip was written, and the amount worked out then. A later edit does not change it.
 */
export class PayslipEarningResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EARNING_KINDS })
  kind: EarningKind;

  /** Basis points for PERCENT_OF_GROSS (1250 = 12.5%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** What was added to gross, integer paise, more than 0. */
  @ApiProperty()
  amountPaise: number;

  /** True for the one line that carries the person's approved incentives (T-783, D-119): it has no rate, `value` is its amount. */
  @ApiProperty()
  incentive: boolean;

  /** True for the line that carries the person's overtime pay (T-1911, D-1911): `value` is the overtime minutes it paid. */
  @ApiProperty()
  overtime: boolean;
}

/**
 * One employer contribution on a payslip (T-754, D-086): the agency's own statutory share (employer PF, ESI), as the
 * component stood when the payslip was written, with the amount worked out then. Not taken from the employee's pay.
 */
export class PayslipEmployerContributionResponse {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: EMPLOYER_CONTRIBUTION_KINDS })
  kind: EmployerContributionKind;

  /** Basis points for PERCENT_OF_GROSS (1200 = 12%), paise for FLAT_PAISE. */
  @ApiProperty()
  value: number;

  /** Monthly ceiling in paise on a percentage, or null for none. */
  @ApiProperty({ type: Number, nullable: true })
  capPaise: number | null;

  /** The wage a percentage is worked out on. */
  @ApiProperty({ enum: WAGE_BASES })
  wageBase: WageBase;

  @ApiProperty({ type: Number, nullable: true })
  wageCeilingPaise: number | null;

  @ApiProperty({ enum: WAGE_CEILING_RULES })
  ceilingRule: WageCeilingRule;

  /** What the agency pays, integer paise, more than 0. */
  @ApiProperty()
  amountPaise: number;
}

/** The days a payslip pays when a final settlement already paid the start of its month (D-1110, D-22508b). */
export class PayslipPartMonth {
  /** First day paid, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  /** Working days it pays. */
  @ApiProperty()
  paidDays: number;

  /** Working days of the whole month. */
  @ApiProperty()
  workingDays: number;
}

/** A payslip in the list, and the body of `GET /payslips/:id`. */
export class PayslipResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as PAY-0001. */
  @ApiProperty()
  code: number;

  /** The month paid for, `YYYY-MM`. A weekly payslip holds the month its week starts in. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** The Monday of the week paid for, `YYYY-MM-DD`, for a weekly payslip (T-506, D-093); null for a monthly one. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  weekStart: string | null;

  /** Gross pay (the salary) for the month (or week), integer paise. */
  @ApiProperty()
  grossPaise: number;

  /** Sum of `earnings`, integer paise, added to gross; 0 when there are none (D-083). */
  @ApiProperty()
  earningsPaise: number;

  /** One line per earning, in payslip order. Empty when none applied. */
  @ApiProperty({ type: [PayslipEarningResponse] })
  earnings: PayslipEarningResponse[];

  /** All earnings: `grossPaise + earningsPaise`, integer paise. */
  @ApiProperty()
  totalEarningsPaise: number;

  /** Approved unpaid leave in the month, in days (0.5 steps), as counted when the payslip was written (D-084). 0 when none. */
  @ApiProperty()
  unpaidLeaveDays: number;

  /** Pay taken off for that leave, integer paise; 0 when none (D-084). */
  @ApiProperty()
  unpaidLeavePaise: number;

  /** Sum of `deductions`, integer paise; 0 when there are none. */
  @ApiProperty()
  deductionsPaise: number;

  /** The TDS part of `deductionsPaise` (T-751, D-134), integer paise; 0 when none. */
  @ApiProperty()
  tdsPaise: number;

  /** Pay after unpaid leave and deductions: `totalEarningsPaise - unpaidLeavePaise - deductionsPaise`, never negative. */
  @ApiProperty()
  netPaise: number;

  /** One line per deduction, in payslip order. Empty when none applied. */
  @ApiProperty({ type: [PayslipDeductionResponse] })
  deductions: PayslipDeductionResponse[];

  /** Sum of `employerContributions`, integer paise; 0 when there are none. Paid by the agency, not part of net (D-086). */
  @ApiProperty()
  employerContributionsPaise: number;

  /** One line per employer contribution, in payslip order. Empty when none applied. */
  @ApiProperty({ type: [PayslipEmployerContributionResponse] })
  employerContributions: PayslipEmployerContributionResponse[];

  @ApiProperty({ type: PayslipEmployee })
  employee: PayslipEmployee;

  @ApiProperty({ type: PersonSummary })
  generatedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The voided payslip this one re-issues, or null when nothing was voided before it (T-507). */
  @ApiProperty({ type: PayslipVoidResponse, nullable: true })
  replaces: PayslipVoidResponse | null;

  /** Set when the payslip pays only part of its month, because a final settlement paid the days before (D-1110); null when it pays the whole month or week. */
  @ApiProperty({ type: PayslipPartMonth, nullable: true })
  partMonth: PayslipPartMonth | null;
}

export class PayslipPage implements Page<PayslipResponse> {
  @ApiProperty({ type: [PayslipResponse] })
  items: PayslipResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Sum of `grossPaise` over every payslip matching the filters, not just this page. */
  @ApiProperty()
  totalGrossPaise: number;
}

/** What a payroll run did. Counts only; the list shows the payslips. */
export class PayrollRunResponse {
  /** `YYYY-MM`; for a weekly run, the month the week starts in. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** The Monday of the week a weekly run paid, `YYYY-MM-DD`; null for a monthly run (T-506, D-093). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  weekStart: string | null;

  /** Payslips written by this run. */
  @ApiProperty()
  created: number;

  /** People paid monthly who already had a payslip for the month (left unchanged). A voided one doesn't count. */
  @ApiProperty()
  alreadyGenerated: number;

  /** People paid monthly, joined by the month's end, with no salary set: no payslip until it is. */
  @ApiProperty()
  missingSalary: number;

  /** People whose deductions come to more than their gross pay: no payslip until a deduction or their salary changes (D-077). */
  @ApiProperty()
  negativeNet: number;

  /** The first names of those people (at most 20). */
  @ApiProperty({ type: [String] })
  negativeNetPeople: string[];

  /** People skipped because their final settlement for the month is approved and already pays it (T-1095, D-1110). */
  @ApiProperty()
  settled: number;

  /** The names of those people (at most 20). */
  @ApiProperty({ type: [String] })
  settledPeople: string[];

  /** Gross pay of the payslips this run wrote, integer paise (D-086). 0 when it wrote none. */
  @ApiProperty()
  grossPaise: number;

  /** Earnings of the payslips this run wrote, integer paise. */
  @ApiProperty()
  earningsPaise: number;

  /** Pay taken off for unpaid leave on the payslips this run wrote, integer paise (D-084). */
  @ApiProperty()
  unpaidLeavePaise: number;

  /** Employer contributions of the payslips this run wrote, integer paise. */
  @ApiProperty()
  employerContributionsPaise: number;

  /** What the payslips this run wrote cost the agency: gross + earnings - unpaid leave + employer contributions, integer paise. */
  @ApiProperty()
  agencyCostPaise: number;
}

/** One employer contribution's total across a month's payslips, grouped by the name printed on them. */
export class PayrollCostContribution {
  @ApiProperty()
  name: string;

  @ApiProperty()
  amountPaise: number;
}

/** `GET /payslips/cost-report`: what a month's payslips in force and final settlements cost the agency (T-754, D-086, D-22508b). */
export class PayrollCostReportResponse {
  /** `YYYY-MM`. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** Payslips in force for the month. */
  @ApiProperty()
  payslips: number;

  /** Payslips with an employer PF or ESIC line: what the statutory returns export holds (T-1102). */
  @ApiProperty()
  statutoryPayslips: number;

  @ApiProperty()
  grossPaise: number;

  @ApiProperty()
  earningsPaise: number;

  /** Pay taken off for unpaid leave (D-084), integer paise. */
  @ApiProperty()
  unpaidLeavePaise: number;

  /** What was taken from employees' pay, for reference; it is not a saving to the agency. */
  @ApiProperty()
  deductionsPaise: number;

  /** What employees were paid: gross + earnings - unpaid leave - deductions. */
  @ApiProperty()
  netPaise: number;

  @ApiProperty()
  employerContributionsPaise: number;

  /** Approved final settlements of the month. */
  @ApiProperty()
  settlements: number;

  /** What they cost: salary due, earnings and incentives, less unpaid leave and notice not served (D-22508b). */
  @ApiProperty()
  settlementPaise: number;

  /** gross + earnings - unpaid leave + employer contributions, plus the settlements. */
  @ApiProperty()
  agencyCostPaise: number;

  /** Each employer contribution's total, by name (at most 50). */
  @ApiProperty({ type: [PayrollCostContribution] })
  contributions: PayrollCostContribution[];
}
