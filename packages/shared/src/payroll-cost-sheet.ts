import type { Role } from "./roles.js";

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315): what the agency's payroll cost for the people deployed at
 * each client site in a month. Totals only, never one person's pay.
 */

/** Roles that read the sheet: the Owner, Managers (their clients) and Accounts. The API enforces it. */
export const COST_SHEET_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export const canReadCostSheet = (role: Role) => (COST_SHEET_READ_ROLES as readonly Role[]).includes(role);

/** File formats of the sheet's download (T-983, D-450): CSV and Excel, the same rows and totals as the screen. */
export const COST_SHEET_EXPORT_FORMATS = ["CSV", "XLSX"] as const;
export type CostSheetExportFormat = (typeof COST_SHEET_EXPORT_FORMATS)[number];

export const COST_SHEET_EXPORT_LABEL: Record<CostSheetExportFormat, string> = { CSV: "CSV", XLSX: "Excel" };

/** Most client-site rows a download holds. Over it the API answers 400 rather than cut the file short (D-450). */
export const COST_SHEET_EXPORT_MAX_ROWS = 5000;

/** The parts of a month's pay cost, in integer paise. `adjustmentsPaise` may be negative (unpaid leave taken off). */
export interface CostSheetParts {
  grossPaise: number;
  benefitsPaise: number;
  adjustmentsPaise: number;
  employerContributionsPaise: number;
  /** What the approved final settlements pay for the month (D-22508b). */
  settlementPaise: number;
}

/** Total cost to the agency: pay, allowances, adjustments, the employer's statutory share and final settlements. */
export function costSheetTotal(parts: CostSheetParts): number {
  return parts.grossPaise + parts.benefitsPaise + parts.adjustmentsPaise + parts.employerContributionsPaise + parts.settlementPaise;
}
