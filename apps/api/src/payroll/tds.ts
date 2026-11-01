import {
  BASIS_POINTS_MAX,
  FINANCIAL_YEAR_MONTHS,
  TAX_REGIME_LABEL,
  type TaxRegime,
} from '@fa/shared';

/** One slab: income above `fromPaise`, up to the next slab's `fromPaise` (none for the last), is taxed at the rate. */
export interface TaxSlabRule {
  fromPaise: number;
  rateBasisPoints: number;
}

/** The Owner's tax rules for one regime (T-751, D-134). Nothing is built in. */
export interface TaxRule {
  standardDeductionPaise: number;
  /** The rebate applies while the taxable income is at most this; 0 means no rebate. */
  rebateLimitPaise: number;
  rebateMaxPaise: number;
  cessBasisPoints: number;
  /** Ascending by `fromPaise`, the first at 0 (the API keeps it so). */
  slabs: readonly TaxSlabRule[];
}

/** `numerator / denominator` rounded half-up to a whole number, in integer maths. */
function roundedDivision(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/**
 * The tax for a year's projected income, in paise: the income less the standard deduction (never below 0), taxed slab
 * by slab, less the rebate when the taxable income is within its limit, plus the cess on what is left. The slab
 * tax is summed before it is rounded, so the paisa is rounded half-up once, never per slab.
 */
export function annualTax(rule: TaxRule, annualIncomePaise: number): number {
  const taxable = Math.max(0, annualIncomePaise - rule.standardDeductionPaise);
  let numerator = 0;
  rule.slabs.forEach((slab, index) => {
    const upTo = rule.slabs[index + 1]?.fromPaise ?? Infinity;
    const portion = Math.min(taxable, upTo) - slab.fromPaise;
    if (portion > 0) numerator += portion * slab.rateBasisPoints;
  });
  const slabTax = roundedDivision(numerator, BASIS_POINTS_MAX);
  const rebate =
    rule.rebateLimitPaise > 0 && taxable <= rule.rebateLimitPaise
      ? Math.min(slabTax, rule.rebateMaxPaise)
      : 0;
  const payable = slabTax - rebate;
  return (
    payable + roundedDivision(payable * rule.cessBasisPoints, BASIS_POINTS_MAX)
  );
}

/**
 * Months from `month` (`YYYY-MM`) to the end of its financial year (March), the month itself counted: April has
 * 12 left, March has 1.
 */
export function monthsLeftInYear(month: string): number {
  const calendarMonth = Number(month.slice(5, 7));
  const sinceApril = calendarMonth >= 4 ? calendarMonth - 4 : calendarMonth + 8;
  return FINANCIAL_YEAR_MONTHS - sinceApril;
}

export interface TdsInput {
  rule: TaxRule;
  /** Payroll month, `YYYY-MM`. */
  month: string;
  /** What the person was paid in the financial year's earlier months (payslips in force): gross + earnings - unpaid leave. */
  paidThisYearPaise: number;
  /** TDS those earlier payslips already took, paise. */
  tdsThisYearPaise: number;
  /** This month's pay: gross + earnings, incentives included, less unpaid leave. */
  monthPayPaise: number;
  /** What the remaining months are projected at: gross + the earning components, never incentives or unpaid leave. */
  regularPayPaise: number;
}

export interface TdsResult {
  /** The yearly income the tax was worked out on. */
  projectedIncomePaise: number;
  annualTaxPaise: number;
  /** This payslip's TDS. */
  tdsPaise: number;
}

/**
 * The month's TDS (T-751, D-134): the tax on the year's projected income, less the TDS already taken this year, spread
 * evenly over the months left including this one. Projected income = pay so far + this month's pay + the other months
 * left at the regular pay. A person who joined mid-year has nothing before their first payslip, so the projection
 * starts at their joining month by itself. Each month starts again from what was actually paid, so a raise, an
 * incentive or unpaid leave moves the rest of the year's instalments; the last month takes whatever is left.
 * Never below 0: tax already taken beyond the year's tax is not refunded.
 */
export function monthlyTds(input: TdsInput): TdsResult {
  const left = monthsLeftInYear(input.month);
  const projectedIncomePaise =
    input.paidThisYearPaise +
    input.monthPayPaise +
    (left - 1) * input.regularPayPaise;
  const annualTaxPaise = annualTax(input.rule, projectedIncomePaise);
  const remaining = annualTaxPaise - input.tdsThisYearPaise;
  return {
    projectedIncomePaise,
    annualTaxPaise,
    tdsPaise: remaining > 0 ? roundedDivision(remaining, left) : 0,
  };
}

/** The payslip line's name: "TDS (new regime)". */
export function tdsLineName(regime: TaxRegime): string {
  return `TDS (${TAX_REGIME_LABEL[regime].toLowerCase()})`;
}
