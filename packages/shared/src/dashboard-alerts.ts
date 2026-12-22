import { FEE_REVISION_DECIDE_ROLES } from "./fee-revisions.js";
import { INVOICE_WRITE_ROLES } from "./invoices.js";
import { JOINING_WRITE_ROLES } from "./joinings.js";
import { RENEWAL_WRITE_ROLES } from "./client-renewals.js";
import { canAccess, findNavItem } from "./nav.js";
import { MANAGEMENT_ROLES, ROLES, SCHEDULING_ROLES, RECRUITING_ROLES, type Role } from "./roles.js";
import { VENDOR_PAYOUT_WRITE_ROLES } from "./vendors.js";
import { VENDOR_LIABILITY_RECORD_ROLES } from "./vendor-liability.js";

/**
 * Dashboard alerts and to-dos (T-779, F-011): a clickable count of things that wait for the signed-in person
 * ("4 invoices to raise"). One registry, so a task adds an alert by adding its kind here and one count function in the
 * API's `dashboard/alerts.ts` (its `Record` type fails to compile until it does); the dashboard widget renders
 * whatever `GET /dashboard` sends and is never edited for a new kind.
 *
 * Each kind names the page it opens (`slug`, a `NavItem`, with the filter in `href`) and the roles it is for: the
 * people who can act on it. `alertsForRole` also drops a kind whose page the role cannot open, so a link never leads
 * to "No access". Roles only decide who sees an alert; the API counts inside the caller's data scope.
 *
 * A kind may also list its newest `ALERT_ITEMS_MAX` things, each a link (T-785b, "open client escalations" lists the
 * clients); that is an optional second function in the API's `ITEMS` map, and the widget renders `items` when it comes.
 */
export const ALERT_KINDS = [
  "INVOICES_TO_RAISE",
  "BILLING_DUE",
  "FEEDBACK_TO_REVIEW",
  "JOININGS_TOMORROW",
  "INTERVIEWS_TO_UPDATE",
  "VENDOR_PAYOUTS_DUE",
  "VENDOR_LIABILITIES_TO_RECORD",
  "POLICIES_TO_READ",
  "CLIENT_ESCALATIONS_OPEN",
  "AGREEMENT_RENEWALS_OPEN",
  "RATE_ESCALATIONS_DUE",
  "FEE_REVISIONS_PENDING",
  "FUNDING_SHORTAGES",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

/** How many of the newest things an alert may list under its count. */
export const ALERT_ITEMS_MAX = 3;

/** The link of one thing an alert lists: a client, and its open escalation, opens that client's sheet. */
export function clientAlertHref(clientId: string): string {
  return `/clients?open=${clientId}`;
}

export interface AlertInfo {
  /** What the count counts, shown after the number ("invoices to raise"); the count carries the plural. */
  label: string;
  /** The module (`NavItem.slug`) the alert opens. */
  slug: string;
  /** The page, with the filter that lists exactly what the count counts. */
  href: string;
  /** Who the alert is for: the roles that can act on it. */
  roles: readonly Role[];
}

export const ALERTS: Record<AlertKind, AlertInfo> = {
  INVOICES_TO_RAISE: { label: "Invoices to raise", slug: "invoices", href: "/invoices?new=1", roles: INVOICE_WRITE_ROLES },
  BILLING_DUE: { label: "Placements due for billing", slug: "invoices", href: "/invoices/billing-due?status=DUE", roles: INVOICE_WRITE_ROLES },
  FEEDBACK_TO_REVIEW: { label: "Daily feedback to review", slug: "feedback", href: "/feedback?status=PENDING", roles: SCHEDULING_ROLES },
  JOININGS_TOMORROW: { label: "Joinings tomorrow", slug: "joinings", href: "/joinings?view=tomorrow", roles: JOINING_WRITE_ROLES },
  INTERVIEWS_TO_UPDATE: { label: "Interviews to update", slug: "interviews", href: "/interviews?when=PAST&outcome=SCHEDULED", roles: RECRUITING_ROLES },
  VENDOR_PAYOUTS_DUE: { label: "Unpaid vendor payouts", slug: "payments", href: "/payments?tab=vendors&status=DUE", roles: VENDOR_PAYOUT_WRITE_ROLES },
  VENDOR_LIABILITIES_TO_RECORD: { label: "Vendor liabilities to record", slug: "payments", href: "/payments?tab=vendors&liabilityToRecord=true", roles: VENDOR_LIABILITY_RECORD_ROLES },
  POLICIES_TO_READ: { label: "Policies to read", slug: "policies", href: "/policies", roles: ROLES },
  CLIENT_ESCALATIONS_OPEN: { label: "Open client escalations", slug: "clients", href: "/clients", roles: MANAGEMENT_ROLES },
  AGREEMENT_RENEWALS_OPEN: { label: "Agreements to renew", slug: "clients", href: "/clients/renewals", roles: RENEWAL_WRITE_ROLES },
  RATE_ESCALATIONS_DUE: { label: "Rate escalations to propose", slug: "clients", href: "/clients/renewals?tab=escalations&due=1", roles: RENEWAL_WRITE_ROLES },
  FEE_REVISIONS_PENDING: { label: "Fee revisions to decide", slug: "clients", href: "/clients?feeRevision=PENDING", roles: FEE_REVISION_DECIDE_ROLES },
  // Clients whose payroll for a month is short of funds and promises as the payout day nears (T-1162, D-1114).
  FUNDING_SHORTAGES: { label: "Clients short of payroll funding", slug: "cost-sheet", href: "/cost-sheet/funding?short=1", roles: ["BOSS", "ACCOUNTS"] },
};

/** The alerts `role` sees, in `ALERT_KINDS` order: the role acts on it, and the page is in its nav. */
export function alertsForRole(role: Role): AlertKind[] {
  return ALERT_KINDS.filter((kind) => {
    const item = findNavItem(ALERTS[kind].slug);
    return ALERTS[kind].roles.includes(role) && item !== undefined && canAccess(role, item);
  });
}
