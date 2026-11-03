import { notificationKindHref, type NotificationKind, type SlaClock } from "@fa/shared";

type Notice = { kind: NotificationKind; month: string | null; slaClock?: SlaClock | null };

/** Where a notification opens: the kind's page from `@fa/shared`; an SLA notice opens the clock it is about (T-889); a reward notice (given or claimed) opens its own month so the reward is on screen (T-436, T-815). */
export function notificationHref(n: Notice): string {
  const href = notificationKindHref(n.kind);
  if (n.kind === "SLA_BREACHED" && n.slaClock) return `${href}&clock=${n.slaClock}`;
  return (n.kind === "REWARD_GIVEN" || n.kind === "REWARD_CLAIMED") && n.month ? `${href}&month=${n.month}` : href;
}
