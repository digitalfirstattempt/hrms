import type { Role } from "./roles.js";

/** Who reads and changes the payroll deduction components (T-505, D-077): the Owner only. */
export const DEDUCTION_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageDeductionComponents(role: Role): boolean {
  return DEDUCTION_COMPONENT_ROLES.some((r) => r === role);
}

/** How a deduction is worked out: a share of gross pay, or the same amount every month. Mirrors the Prisma enum. */
export const DEDUCTION_KINDS = ["PERCENT_OF_GROSS", "FLAT_PAISE"] as const;
export type DeductionKind = (typeof DEDUCTION_KINDS)[number];

export const DEDUCTION_KIND_LABEL: Record<DeductionKind, string> = {
  PERCENT_OF_GROSS: "Percent of gross pay",
  FLAT_PAISE: "Flat amount",
};

/** What a deduction component's change-log row records (T-753, D-079). Mirrors the Prisma enum. */
export const DEDUCTION_COMPONENT_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED"] as const;
export type DeductionComponentAction = (typeof DEDUCTION_COMPONENT_ACTIONS)[number];

export const DEDUCTION_COMPONENT_ACTION_LABEL: Record<DeductionComponentAction, string> = {
  CREATED: "Added",
  UPDATED: "Changed",
  ARCHIVED: "Archived",
};

/** A percentage is stored in basis points (1% = 100), so 12.5% is 1250. 100% is the most. */
export const BASIS_POINTS_MAX = 10_000;

/** Most deduction components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const DEDUCTION_COMPONENTS_MAX = 12;

export const DEDUCTION_NAME_MAX = 60;

/** Who reads and changes the payroll earning components (T-750, D-083): the Owner only. */
export const EARNING_COMPONENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** How an earning is worked out: a share of gross pay, or the same amount every month. Mirrors the Prisma enum. */
export const EARNING_KINDS = ["PERCENT_OF_GROSS", "FLAT_PAISE"] as const;
export type EarningKind = (typeof EARNING_KINDS)[number];

export const EARNING_KIND_LABEL: Record<EarningKind, string> = {
  PERCENT_OF_GROSS: "Percent of gross pay",
  FLAT_PAISE: "Flat amount",
};

/** What an earning component's change-log row records (D-083). Mirrors the Prisma enum. */
export const EARNING_COMPONENT_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED"] as const;
export type EarningComponentAction = (typeof EARNING_COMPONENT_ACTIONS)[number];

export const EARNING_COMPONENT_ACTION_LABEL: Record<EarningComponentAction, string> = {
  CREATED: "Added",
  UPDATED: "Changed",
  ARCHIVED: "Archived",
};

/** Most earning components that may exist at once (archived ones don't count): they all print on one payslip page. */
export const EARNING_COMPONENTS_MAX = 12;

export const EARNING_NAME_MAX = 60;
