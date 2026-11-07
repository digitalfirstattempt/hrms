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
  "SUSPENDED",
  "REACTIVATED",
  "TRIAL_EXTENDED",
  "COMP_GRANTED",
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
  SUSPENDED: "Suspended by the platform",
  REACTIVATED: "Reactivated by the platform",
  TRIAL_EXTENDED: "Trial extended by the platform",
  COMP_GRANTED: "Free period granted by the platform",
};

/** Platform subscription admin (T-1520, D-803): the most one extension or free period may add, in days. */
export const PLATFORM_TRIAL_EXTENSION_MAX_DAYS = 90;
export const PLATFORM_COMP_MAX_DAYS = 366;

/** Length of the free trial every new agency gets, in days. */
export const SUBSCRIPTION_TRIAL_DAYS = 14;

/** The plan a trial runs on (the plan `code`). */
export const SUBSCRIPTION_TRIAL_PLAN_CODE = "GROWTH";

/** "Renew now" is open this many days before the period ends. */
export const SUBSCRIPTION_RENEW_WINDOW_DAYS = 30;

/**
 * Suspension and grace period (T-826, F-093, D-750). What an agency may do follows its subscription: `FULL` while it
 * is paid or trialling; after it lapses `GRACE` (everything works, a banner says so), then `RESTRICTED` (read only),
 * then `SUSPENDED` (only the Subscription page, Support and sign-out). The platform can also suspend an agency.
 */
export const AGENCY_ACCESS_STATES = ["FULL", "GRACE", "RESTRICTED", "SUSPENDED"] as const;
export type AgencyAccessState = (typeof AGENCY_ACCESS_STATES)[number];

export const AGENCY_ACCESS_STATE_LABEL: Record<AgencyAccessState, string> = {
  FULL: "Full access",
  GRACE: "Grace period",
  RESTRICTED: "Read only",
  SUSPENDED: "Suspended",
};

/** Why the shell shows a notice; null in the response when there is nothing to say. */
export const AGENCY_ACCESS_NOTICES = ["TRIAL_ENDING", "PLAN_ENDING", "LAPSED", "SUSPENDED_BY_PLATFORM"] as const;
export type AgencyAccessNotice = (typeof AGENCY_ACCESS_NOTICES)[number];

/** Full access continues this many days after a lapse. */
export const AGENCY_GRACE_DAYS = 7;
/** Then the agency is read only for this many more days before it is suspended. */
export const AGENCY_RESTRICTED_DAYS = 23;
/** The platform operator may set the two lengths (T-1591, D-823) between 0 and these many days; the constants above are the defaults. */
export const AGENCY_GRACE_DAYS_MAX = 90;
export const AGENCY_RESTRICTED_DAYS_MAX = 180;
/** The "ending soon" banner and the first mails start this many days before the period ends. */
export const SUBSCRIPTION_NOTICE_DAYS = [7, 1] as const;

/** Error `code` of a 403 for a write in the read-only state, and for any call in the suspended state. */
export const AGENCY_RESTRICTED = "AGENCY_RESTRICTED";
export const AGENCY_SUSPENDED = "AGENCY_SUSPENDED";
