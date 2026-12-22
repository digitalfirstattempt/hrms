import {
  computeDeductions,
  type DeductionResult,
  type DeductionRule,
} from './deductions.js';
import {
  computeEarnings,
  type ComputedEarning,
  type EarningRule,
} from './earnings.js';
import type { MonthShare } from './month-share.js';
import {
  leaveTakenOff,
  partOfMonth,
  type MonthPart,
  type SettledMonth,
} from './settled-pay.js';
import { monthlyTds, type TaxRule } from './tds.js';

/** What one payslip is worked out from. */
export interface PayslipInput<E, D> {
  /** The person's salary: a month's, or a week's for a weekly payslip. */
  salaryPaise: number;
  share: MonthShare;
  /** Null: the whole period. Set when a final settlement already pays the first days of the month (D-1110). */
  part: MonthPart | null;
  /** Working days a day of leave is priced on. */
  workingDays: number;
  earningComponents: readonly E[];
  /** The deduction components that apply to the person (`componentsFor`). */
  components: readonly D[];
  /** Per series, what the financial year already took, settlements included. */
  paidThisYear: ReadonlyMap<string, number>;
  unpaidHalfDays: number;
  unpaidLeaveDeducts: boolean;
  incentivesPaise: number;
  overtimePaise: number;
  /** Null = no tax rules entered. The year's income and TDS of the months before this one, settlements included. */
  tax: {
    rule: TaxRule;
    month: string;
    paidThisYearPaise: number;
    tdsThisYearPaise: number;
  } | null;
  /** What the month's approved settlements already pay and took. */
  settled: SettledMonth;
}

export interface PayslipAmounts<E, D> {
  grossPaise: number;
  earningLines: ComputedEarning<E>[];
  /** The component lines, the incentives and the overtime. */
  earningsPaise: number;
  unpaidLeavePaise: number;
  tdsPaise: number;
  deductions: DeductionResult<D>;
  netPaise: number;
}

/**
 * The money of one payslip, all integer paise. Everything the month's approved settlements already pay or took is left out
 * (T-2507): the deductions and the TDS are the month's, less what they took, so exit, re-deployment and payslip together come to
 * what one payslip for the whole month would.
 */
export function payslipAmounts<
  E extends EarningRule,
  D extends DeductionRule & { id: string; seriesId?: string },
>(input: PayslipInput<E, D>): PayslipAmounts<E, D> {
  const { salaryPaise, share, part, settled } = input;
  // Components are monthly amounts: worked out on a month's pay, then this payslip's share (D-101).
  const wholeMonthPaise = salaryPaise * share.weeks;
  const grossPaise = part ? partOfMonth(salaryPaise, part) : salaryPaise;
  const whole = computeEarnings(
    input.earningComponents,
    wholeMonthPaise,
    share,
  );
  const earningLines = part
    ? whole.lines
        .map(({ component, amountPaise }) => ({
          component,
          amountPaise: partOfMonth(amountPaise, part),
        }))
        .filter((line) => line.amountPaise > 0)
    : whole.lines;
  // Overtime is pay on top of the salary like incentives, so it moves tax and deductions the same way.
  const earningsPaise =
    earningLines.reduce((total, line) => total + line.amountPaise, 0) +
    input.incentivesPaise +
    input.overtimePaise;
  const unpaidLeavePaise = Math.min(
    grossPaise,
    leaveTakenOff({
      salaryPaise,
      halfDays: input.unpaidHalfDays,
      workingDays: input.workingDays,
      deducts: input.unpaidLeaveDeducts,
      settled,
    }),
  );
  const payPaise = grossPaise + earningsPaise - unpaidLeavePaise;
  const deduct = (tdsPaise: number) =>
    computeDeductions(
      input.components,
      part ? grossPaise : wholeMonthPaise,
      input.paidThisYear,
      earningsPaise - unpaidLeavePaise,
      share,
      tdsPaise,
      { grossPaise: settled.salaryPaise, taken: settled.taken },
    );
  let tdsPaise = 0;
  if (input.tax) {
    const month = monthlyTds({
      ...input.tax,
      monthPayPaise: settled.paidPaise + payPaise,
      regularPayPaise: salaryPaise + whole.totalPaise,
    });
    tdsPaise = Math.max(0, month.tdsPaise - settled.tdsPaise);
  }
  // Days after a settlement are paid even when the TDS it refunded is more than their pay: the year's next payslips take the rest.
  if (part)
    tdsPaise = Math.min(tdsPaise, Math.max(0, payPaise - deduct(0).totalPaise));
  const deductions = deduct(tdsPaise);
  return {
    grossPaise,
    earningLines,
    earningsPaise,
    unpaidLeavePaise,
    tdsPaise,
    deductions,
    netPaise: payPaise - deductions.totalPaise,
  };
}
