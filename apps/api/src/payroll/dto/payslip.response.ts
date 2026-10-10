import {
  EMPLOYEE_TYPES,
  PAYMENT_FREQUENCIES,
  ROLES,
  type EmployeeType,
  type Page,
  type PaymentFrequency,
  type Role,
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
 * A void's audit row (T-507, D-029): which payslip, who voided it, when and why. The body of
 * `POST /payslips/:id/void`, and `replaces` on the payslip a later run wrote in its place.
 */
export class PayslipVoidResponse {
  /** The voided payslip, shown as PAY-0001. */
  @ApiProperty()
  code: number;

  /** The month it paid for, `YYYY-MM`. */
  @ApiProperty({ example: '2026-10' })
  month: string;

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

/** A payslip in the list, and the body of `GET /payslips/:id`. */
export class PayslipResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as PAY-0001. */
  @ApiProperty()
  code: number;

  /** The month paid for, `YYYY-MM`. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** Gross pay for the month, integer paise. Net pay is the same until deductions exist (D-027). */
  @ApiProperty()
  grossPaise: number;

  @ApiProperty({ type: PayslipEmployee })
  employee: PayslipEmployee;

  @ApiProperty({ type: PersonSummary })
  generatedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The voided payslip this one re-issues, or null when nothing was voided before it (T-507). */
  @ApiProperty({ type: PayslipVoidResponse, nullable: true })
  replaces: PayslipVoidResponse | null;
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
  /** `YYYY-MM`. */
  @ApiProperty({ example: '2026-10' })
  month: string;

  /** Payslips written by this run. */
  @ApiProperty()
  created: number;

  /** People paid monthly who already had a payslip for the month (left unchanged). A voided one doesn't count. */
  @ApiProperty()
  alreadyGenerated: number;

  /** People paid monthly, joined by the month's end, with no salary set: no payslip until it is. */
  @ApiProperty()
  missingSalary: number;
}
