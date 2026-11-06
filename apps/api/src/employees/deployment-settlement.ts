import {
  computeDeductions,
  type DeductionRule,
} from '../payroll/deductions.js';
import { unpaidLeaveAmount } from '../payroll/unpaid-leave.js';

/** What the draft is worked out from (T-904, D-355). */
export interface SettlementInput {
  monthlySalaryPaise: number;
  /** Working days (not weekly off, not holiday) from the first day paid to the last working day. */
  workedDays: number;
  /** Working days of the whole exit month: the denominator, as unpaid leave uses (D-084). */
  workingDays: number;
  /** A live monthly payslip already pays the month in full, so nothing is pending. */
  coveredByPayslip: boolean;
  /** Approved unpaid leave half days from the first day paid to the last working day. */
  unpaidHalfDays: number;
  /** The deduction components that apply to this person, already filtered by `componentsFor`. */
  components: readonly (DeductionRule & { id: string; name: string })[];
}

export type SettlementLine = { name: string; amountPaise: number };

export interface SettlementAmounts {
  salaryDuePaise: number;
  unpaidLeavePaise: number;
  deductionsPaise: number;
  lines: SettlementLine[];
  netPaise: number;
}

/**
 * The final settlement draft of an exit (D-355), all integer paise:
 * pending salary = salary x worked days / working days of the month, half-up;
 * unpaid leave = `unpaidLeaveAmount` (the payslip's rule) held to the pending salary;
 * deductions = the payslip's components over the pending salary (`computeDeductions`), held to what is left
 * after unpaid leave, in component order (the last one that fits is cut, the rest dropped);
 * net = pending salary - unpaid leave - deductions, never below 0.
 * No notice-period shortfall: the app has no employee notice rule (D-355).
 */
export function settlementAmounts(input: SettlementInput): SettlementAmounts {
  const { monthlySalaryPaise: salary, workedDays, workingDays } = input;
  const salaryDuePaise =
    input.coveredByPayslip || workingDays <= 0
      ? 0
      : Math.min(
          salary,
          Math.floor(
            (salary * workedDays * 2 + workingDays) / (2 * workingDays),
          ),
        );
  const unpaidLeavePaise = Math.min(
    salaryDuePaise,
    unpaidLeaveAmount(salary, input.unpaidHalfDays, workingDays),
  );
  const pay = salaryDuePaise - unpaidLeavePaise;
  const computed = computeDeductions(input.components, salaryDuePaise);
  const lines: SettlementLine[] = [];
  let left = pay;
  for (const { component, amountPaise } of computed.lines) {
    if (left <= 0) break;
    const amount = Math.min(amountPaise, left);
    lines.push({ name: component.name, amountPaise: amount });
    left -= amount;
  }
  const deductionsPaise = pay - left;
  return {
    salaryDuePaise,
    unpaidLeavePaise,
    deductionsPaise,
    lines,
    netPaise: pay - deductionsPaise,
  };
}
