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

export const EARNING_NAME_MAX = PAY_COMPONENT_NAME_MAX;

/** Who reads and changes the employer contribution components (T-754, D-084): the Owner only. */
export const EMPLOYER_CONTRIBUTION_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export const EMPLOYER_CONTRIBUTION_KINDS = PAY_COMPONENT_KINDS;
export type EmployerContributionKind = PayComponentKind;
export const EMPLOYER_CONTRIBUTION_KIND_LABEL = PAY_COMPONENT_KIND_LABEL;

/** What an employer contribution component's change-log row records (D-084). Mirrors the Prisma enum. */
export const EMPLOYER_CONTRIBUTION_COMPONENT_ACTIONS = PAY_COMPONENT_ACTIONS;
export type EmployerContributionComponentAction = PayComponentAction;
export const EMPLOYER_CONTRIBUTION_COMPONENT_ACTION_LABEL = PAY_COMPONENT_ACTION_LABEL;

/** Most employer contribution components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const EMPLOYER_CONTRIBUTION_COMPONENTS_MAX = 12;

export const EMPLOYER_CONTRIBUTION_NAME_MAX = PAY_COMPONENT_NAME_MAX;
