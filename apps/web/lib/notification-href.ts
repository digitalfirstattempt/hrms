import { notificationKindHref, type NotificationKind } from "@fa/shared";

type Notice = { kind: NotificationKind; month: string | null };

/** Where a notification opens: the kind's page from `@fa/shared`; a reward notice (given or claimed) opens its own month so the reward is on screen (T-436, T-815). */
export function notificationHref(n: Notice): string {
  const href = notificationKindHref(n.kind);
  return (n.kind === "REWARD_GIVEN" || n.kind === "REWARD_CLAIMED") && n.month ? `${href}&month=${n.month}` : href;
}
