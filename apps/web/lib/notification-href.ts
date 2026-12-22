import { canAccess, clientAlertHref, findNavItem, notificationKindHref, type NotificationKind, type Role, type SlaClock } from "@fa/shared";

type Notice = { kind: NotificationKind; month: string | null; slaClock?: SlaClock | null; clientId?: string | null };

/** Whether the role may open this page; an unknown slug counts as open. */
function opens(role: Role, slug: string): boolean {
  const item = findNavItem(slug);
  return !item || canAccess(role, item);
}

/** Where a notification opens: the kind's page from `@fa/shared`; an SLA notice opens the clock it is about (T-889); a reward notice (given or claimed) opens its own month so the reward is on screen (T-436, T-815); a failed or reversed salary payment opens the Disbursement tab on its month, exceptions only (T-1024); a fee revision or client cover notice opens the client's sheet (T-1016, T-1901); a replacement deadline opens the
 * reader's Follow-ups Replacements tab when they cannot open Joinings, as a Recruiter cannot (T-2118, D-2375); so does a replacement case
 * opened by a drop after joining, and the plain drop notice opens Candidates for them (T-2365, D-22365); a reader who opens
 * neither Joinings nor Candidates, as Accounts, gets Billing due for a joined or a dropped notice (T-2435, T-2507). */
export function notificationHref(n: Notice, role?: Role): string {
  const href = notificationKindHref(n.kind);
  if ((n.kind === "REPLACEMENT_DEADLINE" || n.kind === "REPLACEMENT_CASE_OPENED" || n.kind === "CANDIDATE_DROPPED_AFTER_JOINING") && role) {
    if (!opens(role, "joinings")) {
      if (n.kind !== "CANDIDATE_DROPPED_AFTER_JOINING") return "/follow-ups?view=replacements";
      return opens(role, "candidates") ? "/candidates" : "/invoices/billing-due";
    }
  }
  if (n.kind === "CANDIDATE_JOINED" && role && !opens(role, "candidates")) return "/invoices/billing-due";
  if ((n.kind === "FEE_REVISION_ASKED" || n.kind === "FEE_REVISION_DECIDED" || n.kind === "CLIENT_COVER") && n.clientId) return clientAlertHref(n.clientId);
  if (n.kind === "SLA_BREACHED" && n.slaClock) return `${href}&clock=${n.slaClock}`;
  if ((n.kind === "DISBURSEMENT_FAILED" || n.kind === "DISBURSEMENT_REVERSED") && n.month) return `${href}&month=${n.month}`;
  return (n.kind === "REWARD_GIVEN" || n.kind === "REWARD_CLAIMED") && n.month ? `${href}&month=${n.month}` : href;
}
