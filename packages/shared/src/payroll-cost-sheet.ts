import { DEPLOYMENT_READ_ROLES } from "./deployments.js";
import type { Role } from "./roles.js";

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315): what the agency's payroll cost for the people deployed at
 * each client site in a month. Totals only, never one person's pay.
 */

/** Roles that read the sheet: the Owner, Managers (their clients) and Accounts. The API enforces it. */
export const COST_SHEET_READ_ROLES = DEPLOYMENT_READ_ROLES;

export const canReadCostSheet = (role: Role) => (COST_SHEET_READ_ROLES as readonly Role[]).includes(role);

/** The parts of a payslip's cost, in integer paise. `adjustmentsPaise` may be negative (unpaid leave taken off). */
export interface CostSheetParts {
  grossPaise: number;
  benefitsPaise: number;
  adjustmentsPaise: number;
  employerContributionsPaise: number;
}

/** Total cost to the agency: pay, allowances, adjustments and the employer's statutory share. */
export function costSheetTotal(parts: CostSheetParts): number {
  return parts.grossPaise + parts.benefitsPaise + parts.adjustmentsPaise + parts.employerContributionsPaise;
}
