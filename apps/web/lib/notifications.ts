import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { notificationHref } from "@/lib/notification-href";
import { pickUnannounced, readAnnounced, writeAnnounced } from "@/lib/reminder-toasts";

export type AppNotification = components["schemas"]["NotificationResponse"];
export type NotificationPreferences = components["schemas"]["NotificationPreferences"];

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

/** The bell kinds that also pop up as a toast in the app: interview reminders (T-770) and the joining handoff (T-2157). */
export type PopupKind = "INTERVIEW_REMINDER" | "JOINING_HANDOFF";

/**
 * A toast for each unread notice of `kind` that has not been shown in this tab (T-770, D-104): interview reminders, and
 * the joining handoff the onboarding person gets when a candidate is Selected (T-2157, Excel FLOW-036). A change of the
 * bell's unread count fetches the unread rows of the kind; the ids shown are kept in `sessionStorage`, so a reload does
 * not toast them again.
 */
export function useNotificationToasts(unreadCount: number, kind: PopupKind) {
  const router = useRouter();
  const { data } = useQuery({
    queryKey: [NOTIFICATIONS, "popups", kind, unreadCount],
    queryFn: () =>
      unwrap(
        api.GET("/notifications", {
          params: { query: { unread: true, kind, pageSize: BELL_PAGE_SIZE } },
        }),
      ),
    enabled: unreadCount > 0,
  });

  useEffect(() => {
    if (!data) return;
    const announced = readAnnounced(sessionStorage);
    const fresh = pickUnannounced(data.items, announced);
    if (fresh.length === 0) return;
    writeAnnounced(sessionStorage, [...announced, ...fresh.map((n) => n.id)]);
    for (const notification of fresh) {
      toast(notification.message, {
        id: notification.id,
        duration: 15_000,
        action: { label: "Open", onClick: () => router.push(notificationHref(notification)) },
      });
    }
  }, [data, router]);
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

/** The kinds the signed-in person turned off (`GET /notifications/preferences`, T-788, D-124). */
export function useNotificationPreferences() {
  return useQuery({
    queryKey: [NOTIFICATIONS, "preferences"],
    queryFn: () => unwrap(api.GET("/notifications/preferences")),
  });
}

/** Saves the whole list of muted kinds; the answer replaces the cached list. */
export function useSaveNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (muted: NotificationPreferences["muted"]) => unwrap(api.PUT("/notifications/preferences", { body: { muted } })),
    onSuccess: (saved) => queryClient.setQueryData([NOTIFICATIONS, "preferences"], saved),
  });
}
