"use client";

import { NOTIFICATION_KIND_LABEL } from "@fa/shared";
import { useRouter } from "next/navigation";
import { leaveBlocked } from "@/lib/leave-guard";
import { toast } from "sonner";
import { ReminderPopup } from "@/components/shell/reminder-popup";
import { errorMessage } from "@/lib/api/errors";
import { notificationHref } from "@/lib/notification-href";
import { useMarkNotificationRead, usePopupNotifications } from "@/lib/notifications";
import { useCurrentUser } from "@/lib/session";

/** The staff app's reminder popup (T-2343, D-22343): unread payout, incentive, interview and joining reminders. */
export function StaffReminderPopup() {
  const router = useRouter();
  const me = useCurrentUser();
  const { data } = usePopupNotifications();
  const markRead = useMarkNotificationRead();
  const items = (data?.items ?? []).map((n) => ({ ...n, label: NOTIFICATION_KIND_LABEL[n.kind] }));
  const read = (id: string) => markRead.mutate(id, { onError: (e) => toast.error(errorMessage(e)) });
  return (
    <ReminderPopup
      items={items}
      busy={markRead.isPending}
      onRead={(n) => read(n.id)}
      onOpen={(n) => {
        read(n.id);
        const href = notificationHref(n, me.role);
        // A dirty full-page form asks before it is left (T-2395).
        if (!leaveBlocked(href)) router.push(href);
      }}
    />
  );
}
