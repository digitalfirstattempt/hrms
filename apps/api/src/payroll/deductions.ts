import {
  BASIS_POINTS_MAX,
  departmentKey,
  type DeductionKind,
  type EmployeeType,
  type Role,
} from '@fa/shared';
import { shareOfMonth, WHOLE_MONTH, type MonthShare } from './month-share.js';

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
  /** The lines plus the TDS. */
  totalPaise: number;
  /** True when the deductions are more than gross plus earnings: no payslip may be written (net would be negative, D-083). */
  exceedsPay: boolean;
}

/**
 * Works out every component for one month's gross pay. `paidThisYear` is what each component (by id) already
 * took from this person in the financial year, for the yearly ceiling; none given means nothing yet.
 * `earningsPaise` (D-083) is added to the payslip's gross only for the negative-net test; every percentage stays of gross.
 * A component that comes to 0 writes no line.
 * `tdsPaise` (T-751, D-134) is the person's TDS: it comes from the tax slabs, not a component, so it has no line here, but it
 * is part of `totalPaise` and of the negative-net test.
 * A weekly payslip (D-101) passes the monthly-equivalent gross (weekly salary x the Mondays of the month) and
 * its `share`: each month's amount is split across the weeks before the yearly ceiling, and the payslip's
 * own gross is that gross's share (the weekly salary).
 * `settled` is what final settlements already pay and took of the month (T-2507): each component is worked out on the month's
 * gross so far, less what they took, so a flat amount or a cap is taken once however many parts pay the month.
 */
export function computeDeductions<
  C extends DeductionRule & { id: string; seriesId?: string },
>(
  components: readonly C[],
  grossPaise: number,
  paidThisYear: ReadonlyMap<string, number> = new Map(),
  earningsPaise = 0,
  share: MonthShare = WHOLE_MONTH,
  tdsPaise = 0,
  settled: { grossPaise: number; taken: ReadonlyMap<string, number> } = {
    grossPaise: 0,
    taken: new Map(),
  },
): DeductionResult<C> {
  const lines = components
    .map((component) => {
      const series = component.seriesId ?? component.id;
      const month = deductionAmount(component, settled.grossPaise + grossPaise);
      return {
        component,
        amountPaise: heldToYearlyCap(
          Math.max(
            0,
            shareOfMonth(month, share) - (settled.taken.get(series) ?? 0),
          ),
          component.yearlyCapPaise,
          paidThisYear.get(series) ?? 0,
        ),
      };
    })
    .filter((line) => line.amountPaise > 0);
  const totalPaise =
    lines.reduce((sum, line) => sum + line.amountPaise, 0) + tdsPaise;
  return {
    lines,
    totalPaise,
    exceedsPay: totalPaise > shareOfMonth(grossPaise, share) + earningsPaise,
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

/** Who a payslip is for, as far as the deductions care (T-752, D-085). */
export interface DeductionSubject {
  role: Role;
  employeeType: EmployeeType;
  /** `users.department`; null = none (then only components for every department apply, T-2337). */
  department?: string | null;
}

/** A component's applicability: empty lists mean everyone. */
export interface DeductionApplicability {
  appliesToRoles: readonly Role[];
  appliesToEmployeeTypes: readonly EmployeeType[];
  /** Department keys (`departmentKey`); empty = every department (T-2337, D-22337). */
  appliesToDepartments?: readonly string[];
  /** The component series this version belongs to; overrides follow it. Defaults to the component's own id. */
  seriesId?: string;
}

/** One person's override of one component: exempt, or a rate that replaces the component's (T-752, D-085). */
export interface DeductionOverrideRule {
  /** The component's series id (the id of its first version; an unversioned component's own id). */
  componentId: string;
  exempt: boolean;
  kind: DeductionKind | null;
  value: number | null;
  capPaise: number | null;
}

/**
 * The components one person pays, with their own rates (T-752, D-085). A person's override beats
 * applicability: exempt drops the component, a rate replaces `kind`, `value` and `capPaise` (the
 * yearly ceiling stays the component's). Without an override the component applies when its role
 * and employee-type lists are empty or hold the person's. Order is kept.
 */
export function componentsFor<
  C extends DeductionRule & DeductionApplicability & { id: string },
>(
  components: readonly C[],
  person: DeductionSubject,
  overrides: readonly DeductionOverrideRule[] = [],
): C[] {
  const byComponent = new Map(overrides.map((o) => [o.componentId, o]));
  const result: C[] = [];
  for (const component of components) {
    const override = byComponent.get(component.seriesId ?? component.id);
    if (override) {
      if (override.exempt) continue;
      if (override.kind !== null && override.value !== null) {
        result.push({
          ...component,
          kind: override.kind,
          value: override.value,
          capPaise: override.capPaise,
        });
        continue;
      }
    }
    const rolesOk =
      component.appliesToRoles.length === 0 ||
      component.appliesToRoles.includes(person.role);
    const typesOk =
      component.appliesToEmployeeTypes.length === 0 ||
      component.appliesToEmployeeTypes.includes(person.employeeType);
    const departments = component.appliesToDepartments ?? [];
    const departmentOk =
      departments.length === 0 ||
      (person.department != null &&
        departments.includes(departmentKey(person.department)));
    if (rolesOk && typesOk && departmentOk) result.push(component);
  }
  return result;
}
