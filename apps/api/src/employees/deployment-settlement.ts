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
  /** The person's stored notice period in days; null = none stored, so no shortfall (T-1091, D-965). */
  noticePeriodDays: number | null;
  /** `YYYY-MM-DD` the person gave notice; null = no notice given. */
  noticeGivenOn: string | null;
  /** `YYYY-MM-DD` last working day. */
  lastWorkingDay: string;
}

const DAY_MS = 86_400_000;
const NOTICE_DAYS_IN_MONTH = 30;

function dayNumber(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/**
 * Notice shortfall (T-1091, D-965): notice served = calendar days from the day notice was given to the last working
 * day (0 when none given); days short = stored notice days - served, never below 0; the daily rate is the monthly
 * salary / 30, half-up.
 */
export function noticeShortfall(input: {
  monthlySalaryPaise: number;
  noticePeriodDays: number | null;
  noticeGivenOn: string | null;
  lastWorkingDay: string;
}): { servedDays: number; shortDays: number; dailySalaryPaise: number; fullPaise: number } {
  const dailySalaryPaise = Math.floor(
    (input.monthlySalaryPaise * 2 + NOTICE_DAYS_IN_MONTH) /
      (2 * NOTICE_DAYS_IN_MONTH),
  );
  const servedDays = input.noticeGivenOn
    ? Math.max(
        0,
        dayNumber(input.lastWorkingDay) - dayNumber(input.noticeGivenOn),
      )
    : 0;
  const shortDays = Math.max(0, (input.noticePeriodDays ?? 0) - servedDays);
  return {
    servedDays,
    shortDays,
    dailySalaryPaise,
    fullPaise: shortDays * dailySalaryPaise,
  };
}

export type SettlementLine = { name: string; amountPaise: number };

export interface SettlementAmounts {
  salaryDuePaise: number;
  unpaidLeavePaise: number;
  deductionsPaise: number;
  lines: SettlementLine[];
  noticeShortDays: number;
  dailySalaryPaise: number;
  /** What is taken: the full shortfall held to what is left after deductions. */
  noticeShortfallPaise: number;
  netPaise: number;
}

/**
 * The final settlement draft of an exit (D-355), all integer paise:
 * pending salary = salary x worked days / working days of the month, half-up;
 * unpaid leave = `unpaidLeaveAmount` (the payslip's rule) held to the pending salary;
 * deductions = the payslip's components over the pending salary (`computeDeductions`), held to what is left
 * after unpaid leave, in component order (the last one that fits is cut, the rest dropped);
 * notice shortfall = days short x daily salary (`noticeShortfall`), taken from what is left after deductions;
 * net = pending salary - unpaid leave - deductions - notice shortfall, never below 0.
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
  const notice = noticeShortfall({
    monthlySalaryPaise: salary,
    noticePeriodDays: input.noticePeriodDays,
    noticeGivenOn: input.noticeGivenOn,
    lastWorkingDay: input.lastWorkingDay,
  });
  const noticeShortfallPaise = Math.min(left, notice.fullPaise);
  return {
    salaryDuePaise,
    unpaidLeavePaise,
    deductionsPaise,
    lines,
    noticeShortDays: notice.shortDays,
    dailySalaryPaise: notice.dailySalaryPaise,
    noticeShortfallPaise,
    netPaise: left - noticeShortfallPaise,
  };
}
