import {
  computeDeductions,
  type DeductionRule,
} from '../payroll/deductions.js';
import { computeEarnings, type EarningRule } from '../payroll/earnings.js';
import { WHOLE_MONTH } from '../payroll/month-share.js';
import { OVERTIME_LINE_NAME } from '../payroll/overtime.js';
import {
  leaveTakenOff,
  partOfMonth,
  type SettledMonth,
} from '../payroll/settled-pay.js';
import { annualTax, type TaxRule } from '../payroll/tds.js';

/** What the draft is worked out from (T-904, D-355). */
export interface SettlementInput {
  monthlySalaryPaise: number;
  /** Working days (not weekly off, not holiday) up to the last working day that no other approved settlement pays. */
  workedDays: number;
  /** Working days of the whole exit month: the denominator, as unpaid leave uses (D-084). */
  workingDays: number;
  /** A live monthly payslip already pays the month in full, so nothing is pending. */
  coveredByPayslip: boolean;
  /** Approved unpaid leave half days up to the last working day that no other approved settlement counted. */
  unpaidHalfDays: number;
  /** False when the cycle policy pays unpaid leave: the days are only recorded, as on a payslip (T-1911). */
  unpaidLeaveDeducts: boolean;
  /** Overtime pay of the same days, the payslip's rule (T-1911, T-2507). */
  overtimePaise: number;
  /** What the person's other approved settlements of the month already pay and took (T-2507). */
  settled: SettledMonth;
  /** The deduction components that apply to this person, already filtered by `componentsFor`. */
  components: readonly (DeductionRule & {
    id: string;
    seriesId?: string;
    name: string;
  })[];
  /** Active earning components, as the payslip has them (T-1090, D-1131). */
  earningComponents: readonly (EarningRule & { id: string; name: string })[];
  /** Approved, unpaid incentives owed to the person, paise (the payslip's single incentive line). */
  incentivesPaise: number;
  /** What each yearly-capped component already took this financial year, by series, settlements included. */
  paidThisYear: ReadonlyMap<string, number>;
  /** The person's tax regime rules and what the year already holds; null = no rules entered, so no TDS. */
  tax: {
    rule: TaxRule;
    /** gross + earnings - unpaid leave of the payslips in force and the approved settlements this financial year. */
    paidThisYearPaise: number;
    tdsThisYearPaise: number;
  } | null;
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
}): {
  servedDays: number;
  shortDays: number;
  dailySalaryPaise: number;
  fullPaise: number;
} {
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

/** A deduction line keeps its component series, so the next settlement or payslip knows what it took (T-2507). */
export type SettlementDeductionLine = SettlementLine & { seriesId: string };

export interface SettlementAmounts {
  salaryDuePaise: number;
  unpaidLeavePaise: number;
  deductionsPaise: number;
  lines: SettlementDeductionLine[];
  earningsPaise: number;
  earningLines: SettlementLine[];
  incentivesPaise: number;
  tdsPaise: number;
  noticeShortDays: number;
  dailySalaryPaise: number;
  /** What is taken: the full shortfall held to what is left after deductions. */
  noticeShortfallPaise: number;
  netPaise: number;
}

/**
 * The final settlement draft of an exit (D-355), all integer paise:
 * pending salary = salary x worked days / working days of the month, half-up (`partOfMonth`: the parts add up to the month);
 * earnings = the payslip's earning components over the full salary, each pro-rated by worked / working days, half-up
 * (none when a live payslip covers the month), plus the overtime pay as one more line; incentives = the approved ones owed,
 * whole (T-1090, D-1131);
 * unpaid leave = `leaveTakenOff` (the payslip's rule) held to the pending salary;
 * deductions = the payslip's components over the month's salary so far less what its other settlements took
 * (`computeDeductions`, yearly ceilings included; none when a live payslip covers the month, it took them),
 * held to what is left after unpaid leave plus earnings and incentives, in component order (the last one that fits
 * is cut, the rest dropped);
 * TDS = the payslip's tax on the year's income as if this were the last payslip (paid so far + this pay, no
 * projection) less the TDS already taken, never below 0, held to what is left after deductions;
 * notice shortfall = days short x daily salary (`noticeShortfall`), taken from what is left after deductions;
 * net = pending salary + earnings + incentives - unpaid leave - deductions - TDS - notice shortfall, never below 0.
 */
export function settlementAmounts(input: SettlementInput): SettlementAmounts {
  const { monthlySalaryPaise: salary, workedDays, workingDays } = input;
  const { settled } = input;
  const part = {
    daysBefore: settled.days,
    days: input.coveredByPayslip ? 0 : workedDays,
    workingDays,
  };
  const salaryDuePaise = partOfMonth(salary, part);
  const unpaidLeavePaise = Math.min(
    salaryDuePaise,
    leaveTakenOff({
      salaryPaise: salary,
      halfDays: input.unpaidHalfDays,
      workingDays,
      deducts: input.unpaidLeaveDeducts,
      settled,
    }),
  );
  const earningLines: SettlementLine[] = computeEarnings(
    input.earningComponents,
    salary,
  )
    .lines.map(({ component, amountPaise }) => ({
      name: component.name,
      amountPaise: partOfMonth(amountPaise, part),
    }))
    .concat({
      name: OVERTIME_LINE_NAME,
      amountPaise: input.coveredByPayslip ? 0 : input.overtimePaise,
    })
    .filter((line) => line.amountPaise > 0);
  const earningsPaise = earningLines.reduce((s, l) => s + l.amountPaise, 0);
  const incentivesPaise = input.incentivesPaise;
  const pay =
    salaryDuePaise - unpaidLeavePaise + earningsPaise + incentivesPaise;
  const computed = computeDeductions(
    input.coveredByPayslip ? [] : input.components,
    salaryDuePaise,
    input.paidThisYear,
    earningsPaise + incentivesPaise - unpaidLeavePaise,
    WHOLE_MONTH,
    0,
    { grossPaise: settled.salaryPaise, taken: settled.taken },
  );
  const lines: SettlementDeductionLine[] = [];
  let left = pay;
  for (const { component, amountPaise } of computed.lines) {
    if (left <= 0) break;
    const amount = Math.min(amountPaise, left);
    lines.push({
      seriesId: component.seriesId ?? component.id,
      name: component.name,
      amountPaise: amount,
    });
    left -= amount;
  }
  const deductionsPaise = pay - left;
  // True-up against the year's tax so far: positive = tax still owed (held to the pay left), negative = TDS the payslips
  // over-withheld, refunded in full (T-1090, D-1131).
  const tdsTrueUp = input.tax
    ? annualTax(input.tax.rule, input.tax.paidThisYearPaise + pay) -
      input.tax.tdsThisYearPaise
    : 0;
  const tdsPaise = Math.min(left, tdsTrueUp);
  left -= tdsPaise;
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
    earningsPaise,
    earningLines,
    incentivesPaise,
    tdsPaise,
    noticeShortDays: notice.shortDays,
    dailySalaryPaise: notice.dailySalaryPaise,
    noticeShortfallPaise,
    netPaise: left - noticeShortfallPaise,
  };
}
