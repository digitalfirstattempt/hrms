import { isManager, type Role } from "./roles.js";
import type { NotificationKind } from "./tasks.js";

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

/**
 * Kinds about finance records (invoices, collections, write-offs, disputes, fees, vendor payouts) or someone's pay
 * (payslips, incentives, salary payments). A copy of one carries invoice numbers, client names and people's pay events,
 * not just amounts, so a delivery rule may copy it only to `NOTIFICATION_MONEY_ROLES` (T-2148, D-2148, NEW-012):
 * the API refuses any other role or person on the rule (400) and never writes a copy to one.
 */
export const NOTIFICATION_FINANCE_KINDS = [
  "INCENTIVE_APPROVED",
  "PAYSLIP_READY",
  "COLLECTION_ESCALATED",
  "INVOICE_OVERDUE",
  "WRITE_OFF_ASKED",
  "WRITE_OFF_DECIDED",
  "DISPUTE_ASKED",
  "DISPUTE_DECIDED",
  "INVOICE_APPROVAL_ASKED",
  "INVOICE_APPROVAL_DECIDED",
  "DISBURSEMENT_FAILED",
  "DISBURSEMENT_REVERSED",
  "FEE_REVISION_ASKED",
  "FEE_REVISION_DECIDED",
  "RATE_ESCALATION_DUE",
  "PLATFORM_INVOICE_ISSUED",
  "PLATFORM_INVOICE_OVERDUE",
  "INVOICE_EXPECTED_DUE",
  "VENDOR_PAYOUT_DUE",
  "VENDOR_PAYOUT_APPROVED",
  "VENDOR_PAYOUT_OVERDUE",
  "INCENTIVE_DUE",
  "INCENTIVE_OVERDUE",
  "VENDOR_CLAWBACK_PROPOSED",
  "VENDOR_CLAWBACK_APPROVED",
  "RECEIPT_POSTED",
  "VENDOR_CANDIDATE_JOINED",
  "VENDOR_PORTAL_PAYOUT_DUE",
  "VENDOR_PORTAL_PAYOUT_PAID",
  "REPLACEMENT_PERIOD_ENDED",
] as const satisfies readonly NotificationKind[];

export function isFinanceNotificationKind(kind: NotificationKind): boolean {
  return NOTIFICATION_FINANCE_KINDS.some((k) => k === kind);
}

/**
 * The finance kinds about one client's billing and commercials (T-2168a, D-22168a, recommended, Owner may revise). A
 * Manager reads those clients' commercials (`CLIENT_COMMERCIAL_READ_ROLES`, through `clientScope`), so a delivery rule
 * may also copy these to Managers: each Manager gets the copy, amounts shown, only of a notice that names a client
 * they manage (`notifications.clientId`, or the client of `invoiceId`). Pay and vendor payout kinds stay with
 * `NOTIFICATION_MONEY_ROLES`.
 *
 * Only kinds whose writers stamp `clientId` or `invoiceId` belong here, or a rule naming Managers would save and reach
 * nobody. A kind that can be told more than once about one invoice (write-offs, disputes, collections, T-2168aa) stamps
 * `clientId`, never `invoiceId`: `(userId, invoiceId, kind)` is unique on `notifications`.
 */
export const NOTIFICATION_CLIENT_FINANCE_KINDS = [
  "INVOICE_OVERDUE",
  "FEE_REVISION_ASKED",
  "FEE_REVISION_DECIDED",
  "RECEIPT_POSTED",
  "COLLECTION_ESCALATED",
  "WRITE_OFF_ASKED",
  "WRITE_OFF_DECIDED",
  "DISPUTE_ASKED",
  "DISPUTE_DECIDED",
  "INVOICE_APPROVAL_ASKED",
  "INVOICE_APPROVAL_DECIDED",
  "RATE_ESCALATION_DUE",
  "INVOICE_EXPECTED_DUE",
] as const satisfies readonly (typeof NOTIFICATION_FINANCE_KINDS)[number][];

export function isClientFinanceNotificationKind(kind: NotificationKind): boolean {
  return NOTIFICATION_CLIENT_FINANCE_KINDS.some((k) => k === kind);
}

/**
 * Whether a delivery rule may name this role for a copy of this kind (the rule's 400 check). A Manager passes for a
 * client finance kind; the writer then copies to them only the notices about their own clients
 * (`mayReceiveNotificationCopyOf`).
 */
export function mayReceiveNotificationCopy(kind: NotificationKind, role: Role): boolean {
  return (
    !isFinanceNotificationKind(kind) ||
    seesNotificationMoney(role) ||
    (isManager(role) && isClientFinanceNotificationKind(kind))
  );
}

/**
 * Whether one copied notice reads its amounts as written: the money roles always, a Manager when the notice names a
 * client they manage (T-2168a, D-22168a). Everyone else reads `HIDDEN_AMOUNT`.
 */
export function seesCopiedNotificationMoney(role: Role, managesClient: boolean): boolean {
  return seesNotificationMoney(role) || (isManager(role) && managesClient);
}

/** Whether the writer copies this one notice to this person: a finance kind needs its money read, as above. */
export function mayReceiveNotificationCopyOf(kind: NotificationKind, role: Role, managesClient: boolean): boolean {
  if (!isFinanceNotificationKind(kind) || seesNotificationMoney(role)) return true;
  return isManager(role) && managesClient && isClientFinanceNotificationKind(kind);
}

/**
 * Kinds the Owner is not copied on (T-2450, D-22450, assumed default; the Owner may revise). Every other kind, today's
 * and any added later, reaches each active Owner of the agency as a copy, so the Owner sees every business event
 * without setting a delivery rule per kind. These stay out because they are one person's own business (pay, leave,
 * expense and hours decisions, rewards, personal task and meeting alerts, reminders to the person who owns the work),
 * a broadcast the Owner usually wrote, a job cover between two people, or about the platform or the vendor portal.
 */
export const OWNER_UNSEEN_NOTIFICATION_KINDS = [
  "PAYSLIP_READY",
  "INCENTIVE_APPROVED",
  "REWARD_GIVEN",
  "REWARD_CLAIMED",
  "LEAVE_DECIDED",
  "EXPENSE_DECIDED",
  "SHORTFALL_DECIDED",
  "TASK_ASSIGNED",
  "REQUIREMENT_ASSIGNED",
  "FOLLOW_UP_ASSIGNED",
  "MEETING_INVITED",
  "MEETING_RESCHEDULED",
  "MEETING_CANCELLED",
  "MEETING_SOON",
  "TASK_DUE",
  "TASK_OVERDUE",
  "INTERVIEW_REMINDER",
  "INTERVIEW_RESCHEDULE_FOLLOW_UP",
  "INTERVIEW_PENDING_OUTCOME",
  "JOINING_HANDOFF",
  "POLICY_PUBLISHED",
  "ANNOUNCEMENT_POSTED",
  "REQUIREMENT_COVER",
  "CLIENT_COVER",
  "VENDOR_COVER",
  "PLAN_LIMIT_NOTICE",
  "SUBSCRIPTION_EXPIRY",
  "SUBSCRIPTION_EXPIRY_INFO",
  "PLATFORM_INVOICE_ISSUED",
  "PLATFORM_INVOICE_OVERDUE",
  "AGENCY_REQUEST_PENDING",
  "SUPPORT_REQUEST_RAISED",
  "SUPPORT_REQUEST_UPDATED",
  "VENDOR_PORTAL_PAYOUT_DUE",
  "VENDOR_PORTAL_PAYOUT_PAID",
] as const satisfies readonly NotificationKind[];

/** Whether each active Owner of the agency gets a copy of a notice of this kind (T-2450, D-22450). */
export function ownerSeesNotificationKind(kind: NotificationKind): boolean {
  return !OWNER_UNSEEN_NOTIFICATION_KINDS.some((k) => k === kind);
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

/**
 * Staff kinds that open the big reminder popup in the app (T-2343, D-22343) and are emailed by default: when the
 * agency has no delivery rule for the kind, the writer still queues an email to the person (no CC). An Owner rule that
 * switches email off wins. The web polls the unread notices of these kinds and shows the oldest in `ReminderPopup`.
 */
export const POPUP_NOTIFICATION_KINDS = [
  "VENDOR_PAYOUT_DUE",
  "VENDOR_PAYOUT_OVERDUE",
  "INCENTIVE_DUE",
  "INCENTIVE_OVERDUE",
  "INTERVIEW_REMINDER",
  "JOINING_HANDOFF",
] as const satisfies readonly NotificationKind[];

/** The vendor portal twin (T-2343, D-22343): emailed to the vendor's main login by default and shown in its popup. */
export const VENDOR_POPUP_NOTIFICATION_KINDS = [
  "VENDOR_CANDIDATE_JOINED",
  "VENDOR_PORTAL_PAYOUT_DUE",
  "VENDOR_PORTAL_PAYOUT_PAID",
] as const satisfies readonly NotificationKind[];

export type PopupNotificationKind =
  | (typeof POPUP_NOTIFICATION_KINDS)[number]
  | (typeof VENDOR_POPUP_NOTIFICATION_KINDS)[number];

/** Whether a kind pops up and is emailed when the agency has no rule for it (staff or vendor list). */
export function isPopupNotificationKind(kind: NotificationKind): kind is PopupNotificationKind {
  return (
    POPUP_NOTIFICATION_KINDS.some((k) => k === kind) || VENDOR_POPUP_NOTIFICATION_KINDS.some((k) => k === kind)
  );
}
