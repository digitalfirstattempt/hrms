import type { Role } from "./roles.js";

/** Who reads and changes the payroll deduction components (T-505, D-077): the Owner only. */
export const DEDUCTION_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageDeductionComponents(role: Role): boolean {
  return DEDUCTION_COMPONENT_ROLES.some((r) => r === role);
}

/**
 * What deduction and earning components share (T-505, T-750, D-083): how an amount is worked out (a share of gross pay,
 * or the same amount every month), the audit action, and the name limit. Mirrors the Prisma enums.
 */
export const PAY_COMPONENT_KINDS = ["PERCENT_OF_GROSS", "FLAT_PAISE"] as const;
export type PayComponentKind = (typeof PAY_COMPONENT_KINDS)[number];

export const PAY_COMPONENT_KIND_LABEL: Record<PayComponentKind, string> = {
  PERCENT_OF_GROSS: "Percent of gross pay",
  FLAT_PAISE: "Flat amount",
};

export const PAY_COMPONENT_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED"] as const;
export type PayComponentAction = (typeof PAY_COMPONENT_ACTIONS)[number];

export const PAY_COMPONENT_ACTION_LABEL: Record<PayComponentAction, string> = {
  CREATED: "Added",
  UPDATED: "Changed",
  ARCHIVED: "Archived",
};

export const PAY_COMPONENT_NAME_MAX = 60;

export const DEDUCTION_KINDS = PAY_COMPONENT_KINDS;
export type DeductionKind = PayComponentKind;
export const DEDUCTION_KIND_LABEL = PAY_COMPONENT_KIND_LABEL;

/** What a deduction component's change-log row records (T-753, D-079). Mirrors the Prisma enum. */
export const DEDUCTION_COMPONENT_ACTIONS = PAY_COMPONENT_ACTIONS;
export type DeductionComponentAction = PayComponentAction;
export const DEDUCTION_COMPONENT_ACTION_LABEL = PAY_COMPONENT_ACTION_LABEL;

/** A percentage is stored in basis points (1% = 100), so 12.5% is 1250. 100% is the most. */
export const BASIS_POINTS_MAX = 10_000;

/** Most deduction components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const DEDUCTION_COMPONENTS_MAX = 12;

/** Most versions one deduction component may have (T-2337, D-22337), so the payroll read stays bounded. */
export const DEDUCTION_VERSIONS_MAX = 50;

/** The `effectiveFrom` of a component's first version when none is given: it applies to every payroll month (T-2337, D-22337). */
export const DEDUCTION_FROM_THE_START = "2000-01-01";

/** One version of a deduction component, as far as picking the one in force needs (T-2337, D-22337). */
export interface DeductionVersion {
  seriesId: string;
  /** `YYYY-MM-DD`. */
  effectiveFrom: string;
}

/**
 * The version of each component series in force for payroll month `month` (`YYYY-MM`): per series, the latest
 * `effectiveFrom` on or before the month's first day. A series with no such version is left out (it starts later),
 * so a past cycle keeps the rule that was in force then. Order of first appearance is kept.
 */
export function deductionVersionsForCycle<T extends DeductionVersion>(versions: readonly T[], month: string): T[] {
  const day = `${month}-01`;
  const best = new Map<string, T>();
  for (const v of versions) {
    if (v.effectiveFrom > day) continue;
    const cur = best.get(v.seriesId);
    if (!cur || v.effectiveFrom > cur.effectiveFrom) best.set(v.seriesId, v);
  }
  return [...best.values()];
}

/** The statutory kind of a deduction (T-1340, D-1123). Mirrors the Prisma enum; the portal upload layouts read the employee PF share by it. */
export const DEDUCTION_CATEGORIES = ["EMPLOYEE_PF", "OTHER"] as const;
export type DeductionCategory = (typeof DEDUCTION_CATEGORIES)[number];
export const DEDUCTION_CATEGORY_LABEL: Record<DeductionCategory, string> = {
  EMPLOYEE_PF: "Employee PF",
  OTHER: "Other",
};

/** The file the statutory export writes (T-1340, D-1123): our summary CSV, the EPFO ECR text file, or the ESIC monthly contribution sheet. */
export const STATUTORY_LAYOUTS = ["SUMMARY", "EPFO_ECR", "ESIC_SHEET"] as const;
export type StatutoryLayout = (typeof STATUTORY_LAYOUTS)[number];
export const STATUTORY_LAYOUT_LABEL: Record<StatutoryLayout, string> = {
  SUMMARY: "Statutory returns CSV",
  EPFO_ECR: "EPFO ECR file",
  ESIC_SHEET: "ESIC contribution sheet",
};

export const DEDUCTION_NAME_MAX = PAY_COMPONENT_NAME_MAX;

/** Who reads and changes the payroll earning components (T-750, D-083): the Owner only. */
export const EARNING_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export const EARNING_KINDS = PAY_COMPONENT_KINDS;
export type EarningKind = PayComponentKind;
export const EARNING_KIND_LABEL = PAY_COMPONENT_KIND_LABEL;

/** What an earning component's change-log row records (D-083). Mirrors the Prisma enum. */
export const EARNING_COMPONENT_ACTIONS = PAY_COMPONENT_ACTIONS;
export type EarningComponentAction = PayComponentAction;
export const EARNING_COMPONENT_ACTION_LABEL = PAY_COMPONENT_ACTION_LABEL;

/** Most earning components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const EARNING_COMPONENTS_MAX = 12;

/** Most versions one earning component may have, so the payroll read stays bounded (mirrors `DEDUCTION_VERSIONS_MAX`). */
export const EARNING_VERSIONS_MAX = 50;

/** The `effectiveFrom` of an earning's first version when none is given: it applies to every payroll month. */
export const EARNING_FROM_THE_START = DEDUCTION_FROM_THE_START;

/** The version of each earning series in force for payroll month `month` (`YYYY-MM`): same rule as deductions. */
export const earningVersionsForCycle = deductionVersionsForCycle;

export const EARNING_NAME_MAX = PAY_COMPONENT_NAME_MAX;

/** Who changes the employer contribution components (T-754, D-086): the Owner only. */
export const EMPLOYER_CONTRIBUTION_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** Who reads them, the change log and the employer cost preview (T-900, D-357): the Owner, and Accounts read-only. */
export const EMPLOYER_CONTRIBUTION_READ_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export const EMPLOYER_CONTRIBUTION_KINDS = PAY_COMPONENT_KINDS;
export type EmployerContributionKind = PayComponentKind;
export const EMPLOYER_CONTRIBUTION_KIND_LABEL = PAY_COMPONENT_KIND_LABEL;

/** What an employer contribution component's change-log row records (D-086). Mirrors the Prisma enum. */
export const EMPLOYER_CONTRIBUTION_COMPONENT_ACTIONS = [...PAY_COMPONENT_ACTIONS, "REVISED"] as const;
export type EmployerContributionComponentAction = (typeof EMPLOYER_CONTRIBUTION_COMPONENT_ACTIONS)[number];
export const EMPLOYER_CONTRIBUTION_COMPONENT_ACTION_LABEL: Record<EmployerContributionComponentAction, string> = {
  ...PAY_COMPONENT_ACTION_LABEL,
  REVISED: "New version",
};

/** Most employer contribution components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const EMPLOYER_CONTRIBUTION_COMPONENTS_MAX = 12;

export const EMPLOYER_CONTRIBUTION_NAME_MAX = PAY_COMPONENT_NAME_MAX;

/** The statutory kind of an employer cost (T-900, D-357). Mirrors the Prisma enum; it labels and groups, the rules are the component's own fields. */
export const EMPLOYER_COST_CATEGORIES = ["EMPLOYER_PF", "EMPLOYER_ESIC", "GRATUITY", "INSURANCE", "OTHER"] as const;
export type EmployerCostCategory = (typeof EMPLOYER_COST_CATEGORIES)[number];
export const EMPLOYER_COST_CATEGORY_LABEL: Record<EmployerCostCategory, string> = {
  EMPLOYER_PF: "Employer PF",
  EMPLOYER_ESIC: "Employer ESIC",
  GRATUITY: "Gratuity provision",
  INSURANCE: "Insurance",
  OTHER: "Other",
};

/**
 * What a wage ceiling does (T-900, D-357). CAP_BASE: the percentage is worked out on the wage up to the ceiling (provident fund).
 * EXEMPT_ABOVE: a person whose wage is over the ceiling owes nothing (ESIC).
 */
export const WAGE_CEILING_RULES = ["CAP_BASE", "EXEMPT_ABOVE"] as const;
export type WageCeilingRule = (typeof WAGE_CEILING_RULES)[number];
export const WAGE_CEILING_RULE_LABEL: Record<WageCeilingRule, string> = {
  CAP_BASE: "Work out on the wage up to the ceiling",
  EXEMPT_ABOVE: "Nothing owed above the ceiling",
};

/** Which wage an employer cost is worked on (T-1101, D-1120). BASIC falls back to the gross for a person with no basic set. */
export const WAGE_BASES = ["GROSS", "BASIC"] as const;
export type WageBase = (typeof WAGE_BASES)[number];
export const WAGE_BASE_LABEL: Record<WageBase, string> = {
  GROSS: "Gross salary",
  BASIC: "Basic wage",
};

/** How a month's amount is rounded (T-900, D-357). PAISE_HALF_UP is the rule every contribution had before. */
export const EMPLOYER_COST_ROUNDINGS = ["PAISE_HALF_UP", "RUPEE_NEAREST", "RUPEE_UP", "RUPEE_DOWN"] as const;
export type EmployerCostRounding = (typeof EMPLOYER_COST_ROUNDINGS)[number];
export const EMPLOYER_COST_ROUNDING_LABEL: Record<EmployerCostRounding, string> = {
  PAISE_HALF_UP: "Nearest paisa",
  RUPEE_NEAREST: "Nearest rupee",
  RUPEE_UP: "Up to the next rupee",
  RUPEE_DOWN: "Down to the rupee",
};

/** A component that has no start date begins on this day: in force from the beginning of the data. */
export const EMPLOYER_COST_EPOCH = "2000-01-01";

/** Most rows (every version of every cost) that may exist at once, archived ones apart. */
export const EMPLOYER_COST_VERSIONS_MAX = 200;

/**
 * The statutory presets the form offers as a starting point (T-900, D-358): seed defaults only, never applied on their own and
 * never read by payroll. The Owner edits every figure before saving. Percentages are basis points, money paise, ceilings monthly.
 * Source and the assumptions are in D-358.
 */
export const EMPLOYER_COST_PRESETS = [
  { label: "Employer PF (EPF, 12% up to ₹15,000)", name: "Employer PF", category: "EMPLOYER_PF", kind: "PERCENT_OF_GROSS", value: 1200, wageCeilingPaise: 1_500_000, ceilingRule: "CAP_BASE", rounding: "RUPEE_NEAREST" },
  { label: "Employer ESIC (3.25%, wages up to ₹21,000)", name: "Employer ESIC", category: "EMPLOYER_ESIC", kind: "PERCENT_OF_GROSS", value: 325, wageCeilingPaise: 2_100_000, ceilingRule: "EXEMPT_ABOVE", rounding: "RUPEE_UP" },
  { label: "Gratuity provision (4.81%)", name: "Gratuity provision", category: "GRATUITY", kind: "PERCENT_OF_GROSS", value: 481, wageCeilingPaise: null, ceilingRule: "CAP_BASE", rounding: "PAISE_HALF_UP" },
] as const satisfies readonly {
  label: string;
  name: string;
  category: EmployerCostCategory;
  kind: PayComponentKind;
  value: number;
  wageCeilingPaise: number | null;
  ceilingRule: WageCeilingRule;
  rounding: EmployerCostRounding;
}[];

/** Who reads and changes the tax slabs and each person's regime (T-751, D-134): the Owner only. */
export const TAX_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** The two ways a person's salary is taxed. Mirrors the Prisma enum; new is the default. */
export const TAX_REGIMES = ["NEW", "OLD"] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];
export const DEFAULT_TAX_REGIME: TaxRegime = "NEW";

export const TAX_REGIME_LABEL: Record<TaxRegime, string> = {
  NEW: "New regime",
  OLD: "Old regime",
};

/** What a tax change-log row records. Mirrors the Prisma enum. */
export const TAX_CHANGE_KINDS = ["CONFIG", "PERSON_REGIME"] as const;
export type TaxChangeKind = (typeof TAX_CHANGE_KINDS)[number];

/** Most slabs one regime may hold: they fit one settings card. */
export const TAX_SLABS_MAX = 10;

/** Largest slab limit, deduction or rebate in paise: the `Int` column (about 2.1 crore rupees). */
export const TAX_AMOUNT_MAX_PAISE = 2_000_000_000;

/** The financial year runs April to March; a payslip's TDS is spread over the months left in it. */
export const FINANCIAL_YEAR_MONTHS = 12;
