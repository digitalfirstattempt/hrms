import type { EmployerContributionKind } from '@fa/shared';
import { deductionAmount } from './deductions.js';
import { shareOfMonth, WHOLE_MONTH, type MonthShare } from './month-share.js';

/** The fields of an employer contribution component that decide its amount (T-754, D-086). Same maths as an earning. */
export interface EmployerContributionRule {
  kind: EmployerContributionKind;
  /** Basis points for PERCENT_OF_GROSS, paise for FLAT_PAISE. */
  value: number;
  capPaise: number | null;
}

export interface ComputedEmployerContribution<C> {
  component: C;
  amountPaise: number;
}

export interface EmployerContributionResult<C> {
  /** The components that come to more than nothing, in the order given. */
  lines: ComputedEmployerContribution<C>[];
  totalPaise: number;
}

/**
 * Works out every employer contribution component for one month's gross pay (D-086). A percentage is of gross (the
 * salary), never of an earning; the amount is `deductionAmount`, the one place a percentage becomes money.
 * A component that comes to 0 writes no line. The result never touches net pay: the agency pays it.
 * A weekly payslip passes the monthly-equivalent gross and its week's `share` of each amount (D-101).
 */
export function computeEmployerContributions<
  C extends EmployerContributionRule,
>(
  components: readonly C[],
  grossPaise: number,
  share: MonthShare = WHOLE_MONTH,
): EmployerContributionResult<C> {
  const lines = components
    .map((component) => ({
      component,
      amountPaise: shareOfMonth(deductionAmount(component, grossPaise), share),
    }))
    .filter((line) => line.amountPaise > 0);
  return {
    lines,
    totalPaise: lines.reduce((sum, line) => sum + line.amountPaise, 0),
  };
}

/**
 * What one payslip, or a month of them, costs the agency (D-086): the gross salary, plus the earnings
 * added to it, less the pay taken off for unpaid leave (D-084), plus the employer contributions. Deductions are not a saving: they are the employee's
 * share of the pay already counted.
 */
export function agencyCostPaise(parts: {
  grossPaise: number;
  earningsPaise: number;
  unpaidLeavePaise: number;
  employerContributionsPaise: number;
}): number {
  return (
    parts.grossPaise +
    parts.earningsPaise -
    parts.unpaidLeavePaise +
    parts.employerContributionsPaise
  );
}
