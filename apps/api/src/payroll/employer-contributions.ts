import type {
  EmployeeType,
  EmployerContributionKind,
  EmployerCostRounding,
  WageBase,
  WageCeilingRule,
} from '@fa/shared';
import { deductionAmount } from './deductions.js';
import { partOfMonth, type MonthPart } from './settled-pay.js';
import { shareOfMonth, WHOLE_MONTH, type MonthShare } from './month-share.js';

/** The fields of an employer contribution component that decide its amount (T-754, D-086; T-900, D-357). */
export interface EmployerContributionRule {
  kind: EmployerContributionKind;
  /** Basis points for PERCENT_OF_GROSS, paise for FLAT_PAISE. */
  value: number;
  capPaise: number | null;
  /** Employee types it applies to; empty = every type. */
  appliesToEmployeeTypes: readonly EmployeeType[];
  /** Monthly wage in paise, or null for none; `ceilingRule` says what it does. */
  wageCeilingPaise: number | null;
  ceilingRule: WageCeilingRule;
  /** Which wage the percentage and the ceiling work on (T-1101, D-1120). */
  wageBase: WageBase;
  rounding: EmployerCostRounding;
}

/** Why a component gives nothing for a person, or null when it applies (T-900, D-357). */
export type EmployerContributionSkip =
  'EMPLOYEE_TYPE' | 'ABOVE_CEILING' | 'ZERO';

export interface EmployerContributionBreakdown {
  /** The wage the percentage is worked out on, after a CAP_BASE ceiling; the gross for a flat amount. */
  basePaise: number;
  /** The month's amount, 0 when skipped. */
  amountPaise: number;
  skipped: EmployerContributionSkip | null;
}

/** Rounds a month's amount in paise by the rule (T-900, D-357). */
export function roundEmployerCost(
  amountPaise: number,
  rounding: EmployerCostRounding,
): number {
  const rupee = 100;
  switch (rounding) {
    case 'PAISE_HALF_UP':
      return amountPaise;
    case 'RUPEE_NEAREST':
      return Math.floor((amountPaise + rupee / 2) / rupee) * rupee;
    case 'RUPEE_UP':
      return Math.ceil(amountPaise / rupee) * rupee;
    case 'RUPEE_DOWN':
      return Math.floor(amountPaise / rupee) * rupee;
  }
}

/**
 * One component's amount for one person's month gross, and why it is nothing when it is (T-900, D-357). The one place the
 * ceiling, the cap and the rounding meet: applicability by employee type, then the wage ceiling, then `deductionAmount`
 * (basis points half-up), then the cap, then the rounding. The cap always holds after rounding up.
 */
export function employerContributionBreakdown(
  rule: EmployerContributionRule,
  monthGrossPaise: number,
  employeeType: EmployeeType,
  monthBasicPaise: number | null = null,
): EmployerContributionBreakdown {
  // A cost on the basic wage works on the person's basic; with none set it falls back to the gross (T-1101, D-1120).
  const grossPaise =
    rule.wageBase === 'BASIC' && monthBasicPaise !== null
      ? monthBasicPaise
      : monthGrossPaise;
  if (
    rule.appliesToEmployeeTypes.length > 0 &&
    !rule.appliesToEmployeeTypes.includes(employeeType)
  ) {
    return { basePaise: grossPaise, amountPaise: 0, skipped: 'EMPLOYEE_TYPE' };
  }
  const ceiling = rule.wageCeilingPaise;
  if (
    ceiling !== null &&
    rule.ceilingRule === 'EXEMPT_ABOVE' &&
    grossPaise > ceiling
  ) {
    return { basePaise: grossPaise, amountPaise: 0, skipped: 'ABOVE_CEILING' };
  }
  const basePaise =
    ceiling !== null && rule.ceilingRule === 'CAP_BASE'
      ? Math.min(grossPaise, ceiling)
      : grossPaise;
  const worked = deductionAmount(
    { kind: rule.kind, value: rule.value, capPaise: null },
    basePaise,
  );
  const rounded = roundEmployerCost(worked, rule.rounding);
  const amountPaise =
    rule.capPaise === null ? rounded : Math.min(rounded, rule.capPaise);
  return {
    basePaise,
    amountPaise,
    skipped: amountPaise > 0 ? null : 'ZERO',
  };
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
 * Works out every employer contribution component in force for one person's month gross pay (D-086, D-357). A percentage is
 * of gross (the salary, up to a wage ceiling), never of an earning. A component that comes to 0 writes no line. The result
 * never touches net pay: the agency pays it. A weekly payslip passes the monthly-equivalent gross and its week's `share` of
 * each amount (D-101). A payslip for the days after a final settlement passes its `part` (D-1110): the wage ceiling is judged on
 * the whole month's wage and the amount follows the days.
 */
export function computeEmployerContributions<
  C extends EmployerContributionRule,
>(
  components: readonly C[],
  grossPaise: number,
  employeeType: EmployeeType,
  share: MonthShare = WHOLE_MONTH,
  monthBasicPaise: number | null = null,
  part: MonthPart | null = null,
): EmployerContributionResult<C> {
  const lines = components
    .map((component) => {
      const amountPaise = shareOfMonth(
        employerContributionBreakdown(
          component,
          grossPaise,
          employeeType,
          monthBasicPaise,
        ).amountPaise,
        share,
      );
      return {
        component,
        amountPaise: part ? partOfMonth(amountPaise, part) : amountPaise,
      };
    })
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
