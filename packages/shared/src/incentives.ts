import { MANAGEMENT_ROLES, type Role } from "./roles.js";

/**
 * Incentives (T-783, D-119): rules that turn joinings into money for a Recruiter or a Team Lead, an approval step and
 * a payment. The API works out every amount in integer paise; the web app only shows what it returns.
 */

/** Who an incentive rule is for: the person who owns the submission, or their Team Lead. */
export const INCENTIVE_ROLE_SCOPES = ["RECRUITER", "TL"] as const;
export type IncentiveRoleScope = (typeof INCENTIVE_ROLE_SCOPES)[number];
export const INCENTIVE_ROLE_SCOPE_LABEL: Record<IncentiveRoleScope, string> = {
  RECRUITER: "Recruiter",
  TL: "Team Lead",
};

/** How a rule works out an amount: a flat amount per joining, a share of the fee billed to the client, or a monthly slab. */
export const INCENTIVE_RULE_KINDS = ["PER_JOINING", "PERCENT_OF_FEE", "SLAB"] as const;
export type IncentiveRuleKind = (typeof INCENTIVE_RULE_KINDS)[number];
export const INCENTIVE_RULE_KIND_LABEL: Record<IncentiveRuleKind, string> = {
  PER_JOINING: "Flat per joining",
  PERCENT_OF_FEE: "Percent of fee",
  SLAB: "Monthly slab",
};

/** What an incentive row has gone through. `LAPSED` is the system's: the candidate left Joined after it was raised. */
export const INCENTIVE_STATUSES = ["PENDING", "APPROVED", "PAID", "REJECTED", "CANCELLED", "LAPSED"] as const;
export type IncentiveStatus = (typeof INCENTIVE_STATUSES)[number];
export const INCENTIVE_STATUS_LABEL: Record<IncentiveStatus, string> = {
  PENDING: "Pending approval",
  APPROVED: "Approved",
  PAID: "Paid",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  LAPSED: "Lapsed",
};

/** How an incentive was paid: on the monthly payslip, or by hand outside payroll. */
export const INCENTIVE_PAID_VIAS = ["PAYSLIP", "DIRECT"] as const;
export type IncentivePaidVia = (typeof INCENTIVE_PAID_VIAS)[number];

/** What an incentive's event row records. */
export const INCENTIVE_EVENT_KINDS = ["RAISED", "APPROVED", "REJECTED", "PAID", "REVERSED", "CANCELLED", "LAPSED", "HELD", "RELEASED", "REDUCED"] as const;
export type IncentiveEventKind = (typeof INCENTIVE_EVENT_KINDS)[number];

/** What a rule's change-log row records. */
export const INCENTIVE_RULE_ACTIONS = ["CREATED", "UPDATED", "ARCHIVED"] as const;
export type IncentiveRuleAction = (typeof INCENTIVE_RULE_ACTIONS)[number];

/** Who defines rules and approves or rejects incentives: the Owner everywhere, a Manager inside their own chain. */
export const INCENTIVE_RULE_ROLES = MANAGEMENT_ROLES;
export const INCENTIVE_APPROVE_ROLES = MANAGEMENT_ROLES;

/** Who pays an approved incentive by hand (the monthly payroll run pays the rest): Owner and Accounts. */
export const INCENTIVE_PAY_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

/** Everyone reads their own part: the Owner all, a Manager their chain, a TL their team, a Recruiter themselves, Accounts what is approved or paid. */
export const INCENTIVE_READ_ROLES = ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canManageIncentiveRules(role: Role): boolean {
  return INCENTIVE_RULE_ROLES.some((r) => r === role);
}

export function canApproveIncentives(role: Role): boolean {
  return INCENTIVE_APPROVE_ROLES.some((r) => r === role);
}

export function canPayIncentives(role: Role): boolean {
  return INCENTIVE_PAY_ROLES.some((r) => r === role);
}

/** Live (not archived) rules that may exist at once. */
export const INCENTIVE_RULES_MAX = 50;
/** Tiers in one slab rule. */
export const INCENTIVE_SLABS_MAX = 10;
export const MAX_INCENTIVE_NAME = 80;
export const MAX_INCENTIVE_REASON = 500;
/** One incentive, integer paise (Int column). */
export const MAX_INCENTIVE_PAISE = 2 ** 31 - 1;
/** A flat amount or a slab tier's rate per joining, integer paise (Rs 1,00,000): a month's slab total stays inside an Int. */
export const MAX_INCENTIVE_RATE_PAISE = 10_000_000;
/** Months back a rule may start, and that a slab rule looks back over when it raises. */
export const INCENTIVE_LOOKBACK_MONTHS = 12;
/** A share of the fee, in basis points (1% = 100): at most the whole fee. */
export const MAX_INCENTIVE_BASIS_POINTS = 10_000;
/** The most joinings a slab tier can start at. */
export const MAX_SLAB_JOININGS = 1_000;
