import type { Role } from "./roles.js";

/**
 * Subscription lifecycle (T-823, F-090, D-680). An agency has one subscription to a plan; the Owner of the agency
 * runs it. What the other SaaS tasks read from it: `status` and `currentPeriodEnd` (limits T-824, suspension T-826),
 * the plan `code` (limits), `pricePaise` (platform invoices T-825).
 */

/** Who reads and changes their own agency's subscription. */
export const SUBSCRIPTION_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageSubscription(role: Role): boolean {
  return SUBSCRIPTION_ROLES.some((r) => r === role);
}

/** Mirrors the Prisma enum `BillingInterval`. */
export const BILLING_INTERVALS = ["MONTHLY", "YEARLY"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const BILLING_INTERVAL_LABEL: Record<BillingInterval, string> = {
  MONTHLY: "Monthly",
  YEARLY: "Yearly",
};

/** Mirrors the Prisma enum `SubscriptionStatus`. */
export const SUBSCRIPTION_STATUSES = ["TRIALING", "ACTIVE", "CANCELLED", "EXPIRED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABEL: Record<SubscriptionStatus, string> = {
  TRIALING: "Trial",
  ACTIVE: "Active",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

/** Mirrors the Prisma enum `SubscriptionChangeAction`. */
export const SUBSCRIPTION_CHANGE_ACTIONS = [
  "TRIAL_STARTED",
  "SUBSCRIBED",
  "UPGRADED",
  "DOWNGRADE_SCHEDULED",
  "CHANGE_UNSCHEDULED",
  "CANCEL_SCHEDULED",
  "RESUMED",
  "RENEWED",
  "CANCELLED",
  "TRIAL_EXPIRED",
] as const;
export type SubscriptionChangeAction = (typeof SUBSCRIPTION_CHANGE_ACTIONS)[number];

export const SUBSCRIPTION_CHANGE_LABEL: Record<SubscriptionChangeAction, string> = {
  TRIAL_STARTED: "Trial started",
  SUBSCRIBED: "Subscribed",
  UPGRADED: "Upgraded",
  DOWNGRADE_SCHEDULED: "Plan change scheduled for renewal",
  CHANGE_UNSCHEDULED: "Scheduled plan change removed",
  CANCEL_SCHEDULED: "Cancellation scheduled",
  RESUMED: "Cancellation withdrawn",
  RENEWED: "Renewed",
  CANCELLED: "Cancelled",
  TRIAL_EXPIRED: "Trial ended",
};

/** Length of the free trial every new agency gets, in days. */
export const SUBSCRIPTION_TRIAL_DAYS = 14;

/** The plan a trial runs on (the plan `code`). */
export const SUBSCRIPTION_TRIAL_PLAN_CODE = "GROWTH";

/** "Renew now" is open this many days before the period ends. */
export const SUBSCRIPTION_RENEW_WINDOW_DAYS = 30;
