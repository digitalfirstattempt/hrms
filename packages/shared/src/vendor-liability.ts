import type { ClientDropPayoutRule } from "./clients.js";
import type { Role } from "./roles.js";

/**
 * Vendor replacement liability (T-851, F-118, D-351 to D-353): a placed candidate leaves inside the replacement
 * period of the vendor's agreement, so the vendor owes part or all of the payout back. One row per case, recorded by
 * Owner or Accounts, decided by Owner or a Manager of the vendor.
 *
 * - `DROPOUT`: the candidate left; the liability is pro rata, the share of the replacement period not served.
 * - `REPLACED`: the vendor is to replace the placement; the liability is the whole payout.
 */
export const VENDOR_LIABILITY_REASONS = ["DROPOUT", "REPLACED"] as const;
export type VendorLiabilityReason = (typeof VENDOR_LIABILITY_REASONS)[number];

export const VENDOR_LIABILITY_REASON_LABEL: Record<VendorLiabilityReason, string> = {
  DROPOUT: "Candidate dropped out",
  REPLACED: "Placement replaced",
};

/** How the amount was worked out, kept on the row so a later change of the rule never moves it. */
export const VENDOR_LIABILITY_RULES = ["PRO_RATA", "FULL"] as const;
export type VendorLiabilityRule = (typeof VENDOR_LIABILITY_RULES)[number];

export const VENDOR_LIABILITY_RULE_LABEL: Record<VendorLiabilityRule, string> = {
  PRO_RATA: "Pro rata by days not served",
  FULL: "Whole payout",
};

export const VENDOR_LIABILITY_STATUSES = ["PROPOSED", "APPROVED", "REJECTED"] as const;
export type VendorLiabilityStatus = (typeof VENDOR_LIABILITY_STATUSES)[number];

export const VENDOR_LIABILITY_STATUS_LABEL: Record<VendorLiabilityStatus, string> = {
  PROPOSED: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** Longest note on a liability, a decision or a recovery. */
export const MAX_LIABILITY_NOTE = 500;

/** Who records a liability and a recovery: the payout write roles (Owner, Accounts). */
export const VENDOR_LIABILITY_RECORD_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

/** Who approves or rejects a liability: the payout approval roles (Owner, Manager). */
export const VENDOR_LIABILITY_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canRecordVendorLiability(role: Role): boolean {
  return VENDOR_LIABILITY_RECORD_ROLES.some((r) => r === role);
}

export function canDecideVendorLiability(role: Role): boolean {
  return VENDOR_LIABILITY_DECIDE_ROLES.some((r) => r === role);
}

/**
 * The liability for a leaver (D-351): `PRO_RATA` is the payout amount times the days of the replacement period not
 * served over the period, half up in integer paise, at most the amount. `FULL` is the amount. Days served is the days
 * from joining to the day they left (0 on the joining day).
 */
export function liabilityAmountPaise(
  rule: VendorLiabilityRule,
  amountPaise: number,
  daysServed: number,
  periodDays: number,
): number {
  if (rule === "FULL" || periodDays <= 0) return amountPaise;
  const unserved = Math.max(0, periodDays - daysServed);
  return Math.min(amountPaise, Math.floor((amountPaise * unserved * 2 + periodDays) / (periodDays * 2)));
}

/**
 * The vendor liability a client's drop payout rule presets on a drop after joining inside the replacement period
 * (T-2367, D-22367): `ZERO` owes the whole payout back (`FULL`), `PRO_RATA` the share of the period not served
 * (`PRO_RATA`), `FULL` nothing (null: no liability).
 */
export function dropLiabilityRule(rule: ClientDropPayoutRule): VendorLiabilityRule | null {
  switch (rule) {
    case "ZERO":
      return "FULL";
    case "PRO_RATA":
      return "PRO_RATA";
    case "FULL":
      return null;
  }
}

/**
 * What is kept of a recruiter incentive on a drop after joining inside the replacement period (T-2367, D-22367): the
 * amount less what the vendor would owe back under the same rule (`liabilityAmountPaise`, the one pro-rata formula), so
 * `ZERO` keeps 0, `PRO_RATA` the share of the period served (half up in paise on the part taken off) and `FULL` all.
 */
export function droppedIncentiveKeptPaise(
  rule: ClientDropPayoutRule,
  amountPaise: number,
  daysServed: number,
  periodDays: number,
): number {
  const liability = dropLiabilityRule(rule);
  if (!liability) return amountPaise;
  return amountPaise - liabilityAmountPaise(liability, amountPaise, daysServed, periodDays);
}

/**
 * Where a placed candidate stands, as the vendor portal shows it on each payout (T-2334, FLOW-049, D-22334, recommended,
 * Owner may revise). Derived, never stored: `ACTIVE` until the person drops (`joinings.droppedOn`), `DROPPED` after a drop
 * with no replacement yet, `REPLACED` once the replacement case's candidate has joined.
 */
export const PAYOUT_JOINING_STATUSES = ["ACTIVE", "DROPPED", "REPLACED"] as const;
export type PayoutJoiningStatus = (typeof PAYOUT_JOINING_STATUSES)[number];

export const PAYOUT_JOINING_STATUS_LABEL: Record<PayoutJoiningStatus, string> = {
  ACTIVE: "Active",
  DROPPED: "Dropped",
  REPLACED: "Replaced",
};
