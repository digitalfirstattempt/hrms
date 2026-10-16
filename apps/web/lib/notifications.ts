import type { NotificationKind } from "@fa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

/** The page a notification opens. */
export const NOTIFICATION_HREF: Record<NotificationKind, string> = {
  TASK_ASSIGNED: "/tasks",
  FOLLOW_UP_ASSIGNED: "/follow-ups",
  MEETING_INVITED: "/tasks?view=meetings",
  MEETING_RESCHEDULED: "/tasks?view=meetings",
  MEETING_CANCELLED: "/tasks?view=meetings",
  LEAVE_ASKED: "/attendance?tab=leave&view=decide",
  LEAVE_DECIDED: "/attendance?tab=leave",
  LEAVE_CANCELLED: "/attendance?tab=leave",
  REWARD_GIVEN: "/performance?tab=rewards",
};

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
