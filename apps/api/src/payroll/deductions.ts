import { BASIS_POINTS_MAX, type DeductionKind } from '@fa/shared';

/** The fields of a deduction component that decide its amount (T-505, D-077). */
export interface DeductionRule {
  kind: DeductionKind;
  /** Basis points for PERCENT_OF_GROSS, paise for FLAT_PAISE. */
  value: number;
  capPaise: number | null;
  /** Most that may be taken in one financial year (April to March), or null for none (T-753, D-079). */
  yearlyCapPaise: number | null;
}

/**
 * One deduction's (or, since D-083, one earning's) amount in paise (D-077). The only place a percentage is turned into money: gross x
 * basis points / 10000, rounded half-up to a whole paisa (all integer math, so no float error), then
 * held to the cap when there is one. A flat amount is its value. Gross is at most about 2.1 billion
 * paise (Int) and basis points at most 10000, so the product stays far below 2^53.
 */
export function deductionAmount(
  rule: Pick<DeductionRule, 'kind' | 'value' | 'capPaise'>,
  grossPaise: number,
): number {
  const amount =
    rule.kind === 'PERCENT_OF_GROSS'
      ? Math.floor(
          (grossPaise * rule.value + BASIS_POINTS_MAX / 2) / BASIS_POINTS_MAX,
        )
      : rule.value;
  return rule.capPaise === null ? amount : Math.min(amount, rule.capPaise);
}

/**
 * What may still be taken this financial year (D-079): the month's amount held to what is left of
 * the yearly ceiling after what earlier payslips of the year already took. Never below 0.
 */
export function heldToYearlyCap(
  amountPaise: number,
  yearlyCapPaise: number | null,
  paidThisYearPaise: number,
): number {
  if (yearlyCapPaise === null) return amountPaise;
  return Math.min(amountPaise, Math.max(0, yearlyCapPaise - paidThisYearPaise));
}

export interface ComputedDeduction<C> {
  component: C;
  amountPaise: number;
}

export interface DeductionResult<C> {
  /** The components that come to more than nothing, in the order given. */
  lines: ComputedDeduction<C>[];
  totalPaise: number;
  /** True when the deductions are more than gross plus earnings: no payslip may be written (net would be negative, D-083). */
  exceedsPay: boolean;
}

/**
 * Works out every component for one gross pay. `paidThisYear` is what each component (by id) already
 * took from this person in the financial year, for the yearly ceiling; none given means nothing yet.
 * `earningsPaise` (D-083) is added to gross only for the negative-net test; every percentage stays of gross.
 * A component that comes to 0 writes no line.
 */
export function computeDeductions<C extends DeductionRule & { id: string }>(
  components: readonly C[],
  grossPaise: number,
  paidThisYear: ReadonlyMap<string, number> = new Map(),
  earningsPaise = 0,
): DeductionResult<C> {
  const lines = components
    .map((component) => ({
      component,
      amountPaise: heldToYearlyCap(
        deductionAmount(component, grossPaise),
        component.yearlyCapPaise,
        paidThisYear.get(component.id) ?? 0,
      ),
    }))
    .filter((line) => line.amountPaise > 0);
  const totalPaise = lines.reduce((sum, line) => sum + line.amountPaise, 0);
  return {
    lines,
    totalPaise,
    exceedsPay: totalPaise > grossPaise + earningsPaise,
  };
}

/**
 * The financial year (1 April to 31 March, India) a payroll month falls in, as `YYYY-MM-DD` first
 * day and the first day of the next year, for the yearly ceiling (T-753, D-079). `month` is `YYYY-MM`.
 */
export function financialYearOf(month: string): { start: string; end: string } {
  const year = Number(month.slice(0, 4));
  const startYear = Number(month.slice(5, 7)) >= 4 ? year : year - 1;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-04-01` };
}
