import type { EarningKind } from '@fa/shared';
import { deductionAmount } from './deductions.js';

/** The fields of an earning component that decide its amount (T-750, D-083). Same maths as a deduction, no yearly ceiling. */
export interface EarningRule {
  kind: EarningKind;
  /** Basis points for PERCENT_OF_GROSS, paise for FLAT_PAISE. */
  value: number;
  capPaise: number | null;
}

export interface ComputedEarning<C> {
  component: C;
  amountPaise: number;
}

export interface EarningResult<C> {
  /** The components that come to more than nothing, in the order given. */
  lines: ComputedEarning<C>[];
  totalPaise: number;
}

/**
 * Works out every earning component for one gross pay (D-083). A percentage is of gross (the salary),
 * never of another earning; the amount is `deductionAmount`, the one place a percentage becomes money.
 * A component that comes to 0 writes no line.
 */
export function computeEarnings<C extends EarningRule>(
  components: readonly C[],
  grossPaise: number,
): EarningResult<C> {
  const lines = components
    .map((component) => ({
      component,
      amountPaise: deductionAmount(component, grossPaise),
    }))
    .filter((line) => line.amountPaise > 0);
  return {
    lines,
    totalPaise: lines.reduce((sum, line) => sum + line.amountPaise, 0),
  };
}
