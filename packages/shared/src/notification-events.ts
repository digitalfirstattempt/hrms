import type { Role } from "./roles.js";

/**
 * Who sets the delivery rules per notification kind (T-2148, D-2148): in-app on or off, email on or off, extra
 * recipients, CC and the reminder. The sheet's "Super Admin" is each agency's Owner (D-1732); the platform admin is an
 * Owner of the platform agency and sets the platform kinds the same way.
 */
export const NOTIFICATION_EVENT_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageNotificationEvents(role: Role): boolean {
  return NOTIFICATION_EVENT_ROLES.some((r) => r === role);
}

/**
 * Who reads money amounts in a notice sent to them because of a delivery rule (T-2148, D-2148): the roles that see
 * every finance column (salary, invoices, payments, payouts; data-model "Columns per role"). Everyone else, and every
 * CC address, reads the notice with each amount replaced by `HIDDEN_AMOUNT`.
 */
export const NOTIFICATION_MONEY_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function seesNotificationMoney(role: Role): boolean {
  return NOTIFICATION_MONEY_ROLES.some((r) => r === role);
}

/** What a hidden amount reads as. */
export const HIDDEN_AMOUNT = "₹ (hidden)";

/** A rupee amount as the API writes it in a sentence: "₹92,040", "-₹5,000.50", "INR 35,000.00", "Rs. 500". */
const MONEY_PATTERN = /-?(?:₹|\bINR\b|\bRs\.?)\s?-?\d[\d,]*(?:\.\d+)?/g;

/** The text with every rupee amount replaced by `HIDDEN_AMOUNT`. */
export function hideMoneyAmounts(text: string): string {
  return text.replace(MONEY_PATTERN, HIDDEN_AMOUNT);
}

/** Limits on one kind's rule; the API answers 400 above them. */
export const NOTIFICATION_EVENT_RECIPIENTS_MAX = 50;
export const NOTIFICATION_EVENT_CC_MAX = 10;
export const NOTIFICATION_REMINDER_MIN_HOURS = 1;
export const NOTIFICATION_REMINDER_MAX_HOURS = 168;

/** How one notification email stands (Prisma enum `NotificationEmailStatus`). */
export const NOTIFICATION_EMAIL_STATUSES = ["PENDING", "SENT", "SKIPPED", "FAILED"] as const;
export type NotificationEmailStatus = (typeof NOTIFICATION_EMAIL_STATUSES)[number];

export const NOTIFICATION_EMAIL_STATUS_LABEL: Record<NotificationEmailStatus, string> = {
  PENDING: "Waiting to send",
  SENT: "Sent",
  SKIPPED: "Skipped",
  FAILED: "Failed",
};
