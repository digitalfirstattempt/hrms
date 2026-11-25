import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_PAGE_SIZE, POPUP_NOTIFICATION_KINDS } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AppNotification = components["schemas"]["NotificationResponse"];

/** Query keys of the topbar bell (D-019). */
const NOTIFICATIONS = "notifications";

/** How often the bell re-checks for new notifications while the tab is visible (D-019). */
const POLL_MS = 60_000;

/** Latest notifications shown in the bell. */
const BELL_PAGE_SIZE = 10;

/** Unread count for the bell badge (`GET /notifications/unread-count`), polled while the tab is visible. */
export function useUnreadCount() {
  return useQuery({
    queryKey: [NOTIFICATIONS, "unread-count"],
    queryFn: () => unwrap(api.GET("/notifications/unread-count")),
    refetchInterval: POLL_MS,
  });
}

/** The latest notifications, loaded when the bell opens. */
export function useLatestNotifications(enabled: boolean) {
  return useQuery({
    queryKey: [NOTIFICATIONS, "latest"],
    queryFn: () => unwrap(api.GET("/notifications", { params: { query: { pageSize: BELL_PAGE_SIZE } } })),
    enabled,
  });
}

/** Unread notices of the popup kinds (T-2343, D-22343), polled with the bell; `ReminderPopup` shows the oldest. */
export function usePopupNotifications() {
  return useQuery({
    queryKey: [NOTIFICATIONS, "popups"],
    queryFn: () =>
      unwrap(
        api.GET("/notifications", {
          params: { query: { unread: true, kinds: [...POPUP_NOTIFICATION_KINDS], pageSize: MAX_PAGE_SIZE } },
        }),
      ),
    refetchInterval: POLL_MS,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/notifications/{id}/read", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [NOTIFICATIONS] }),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/notifications/read-all")),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [NOTIFICATIONS] }),
  });
}
