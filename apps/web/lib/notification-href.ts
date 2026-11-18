import { clientAlertHref, notificationKindHref, type NotificationKind, type SlaClock } from "@fa/shared";

type Notice = { kind: NotificationKind; month: string | null; slaClock?: SlaClock | null; clientId?: string | null };

/** Where a notification opens: the kind's page from `@fa/shared`; an SLA notice opens the clock it is about (T-889); a reward notice (given or claimed) opens its own month so the reward is on screen (T-436, T-815); a failed or reversed salary payment opens the Disbursement tab on its month, exceptions only (T-1024); a fee revision or client cover notice opens the client's sheet (T-1016, T-1901). */
export function notificationHref(n: Notice): string {
  const href = notificationKindHref(n.kind);
  if ((n.kind === "FEE_REVISION_ASKED" || n.kind === "FEE_REVISION_DECIDED" || n.kind === "CLIENT_COVER") && n.clientId) return clientAlertHref(n.clientId);
  if (n.kind === "SLA_BREACHED" && n.slaClock) return `${href}&clock=${n.slaClock}`;
  if ((n.kind === "DISBURSEMENT_FAILED" || n.kind === "DISBURSEMENT_REVERSED") && n.month) return `${href}&month=${n.month}`;
  return (n.kind === "REWARD_GIVEN" || n.kind === "REWARD_CLAIMED") && n.month ? `${href}&month=${n.month}` : href;
}
