import { BASIS_POINTS_MAX, type DeductionKind } from '@fa/shared';

/** The fields of a deduction component that decide its amount (T-505, D-077). */
export interface DeductionRule {
  kind: DeductionKind;
  /** Basis points for PERCENT_OF_GROSS, paise for FLAT_PAISE. */
  value: number;
  capPaise: number | null;
}

/**
 * One deduction's amount in paise (D-077). The only place a percentage is turned into money: gross x
 * basis points / 10000, rounded half-up to a whole paisa (all integer math, so no float error), then
 * held to the cap when there is one. A flat amount is its value. Gross is at most about 2.1 billion
 * paise (Int) and basis points at most 10000, so the product stays far below 2^53.
 */
export function deductionAmount(
  rule: DeductionRule,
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

export interface ComputedDeduction<C> {
  component: C;
  amountPaise: number;
}

export interface DeductionResult<C> {
  /** The components that come to more than nothing, in the order given. */
  lines: ComputedDeduction<C>[];
  totalPaise: number;
  /** True when the deductions are more than gross pay: no payslip may be written (net would be negative). */
  exceedsGross: boolean;
}

/** Works out every component for one gross pay. A component that comes to 0 writes no line. */
export function computeDeductions<C extends DeductionRule>(
  components: readonly C[],
  grossPaise: number,
): DeductionResult<C> {
  const lines = components
    .map((component) => ({
      component,
      amountPaise: deductionAmount(component, grossPaise),
    }))
    .filter((line) => line.amountPaise > 0);
  const totalPaise = lines.reduce((sum, line) => sum + line.amountPaise, 0);
  return { lines, totalPaise, exceedsGross: totalPaise > grossPaise };
}
