import { useEffect, useRef } from "react";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_PAGE_SIZE, POPUP_NOTIFICATION_KINDS } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { playNotificationSound, shouldPlayNotificationSound } from "@/lib/notification-sound";

export type AppNotification = components["schemas"]["NotificationResponse"];
export type NotificationPreferences = components["schemas"]["NotificationPreferencesResponse"];

/** Query keys of the topbar bell (D-019). */
const NOTIFICATIONS = "notifications";

/** Query key of the person's own notification preferences (T-2433). */
const PREFERENCES = "notification-preferences";

/** How often the bell re-checks for new notifications while the tab is visible (D-019). */
const POLL_MS = 60_000;

/** Notifications the bell loads at a time. */
const BELL_PAGE_SIZE = 10;

/** Unread count for the bell badge (`GET /notifications/unread-count`), polled while the tab is visible. */
export function useUnreadCount() {
  return useQuery({
    queryKey: [NOTIFICATIONS, "unread-count"],
    queryFn: () => unwrap(api.GET("/notifications/unread-count")),
    refetchInterval: POLL_MS,
  });
}

/**
 * Plays one short sound when the unread count rises (T-2433, D-22433). The first count only records itself, a fall lowers the
 * mark, the same count never plays twice, and a rise while muted (or while the preference is still loading) is silent and
 * does not play later. `muted` is `undefined` until the preference is known. A browser that refuses the sound stays silent.
 */
export function useNotificationSound(count: number | undefined, muted: boolean | undefined) {
  const last = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (count === undefined) return;
    const previous = last.current;
    last.current = count;
    if (muted === false && shouldPlayNotificationSound(previous, count)) void playNotificationSound();
  }, [count, muted]);
}

/** The signed-in person's own notification preferences (`GET /notifications/preferences`, T-2433): the sound mute. */
export function useNotificationPreferences() {
  return useQuery({
    queryKey: [PREFERENCES],
    queryFn: () => unwrap(api.GET("/notifications/preferences")),
  });
}

export function useSetNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { soundMuted: boolean }) => unwrap(api.PUT("/notifications/preferences", { body })),
    onSuccess: (data) => queryClient.setQueryData([PREFERENCES], data),
  });
}

/** The person's notifications, newest first, loaded when the bell opens and a page more with each "Show more" (T-2387a). */
export function useLatestNotifications(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [NOTIFICATIONS, "latest"],
    queryFn: ({ pageParam }) => unwrap(api.GET("/notifications", { params: { query: { page: pageParam, pageSize: BELL_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    // A notice that arrives between two pages pushes one row onto the next page: show it once.
    select: ({ pages }) => [...new Map(pages.flatMap((p) => p.items).map((n) => [n.id, n])).values()],
    enabled,
  });
}

/** One page of the person's notifications for the Notifications page (T-2387a); `unread` leaves out read (`true`) or unread (`false`) ones. */
export function useNotifications(query: { page: number; pageSize: number; unread?: boolean }) {
  return useQuery({
    queryKey: [NOTIFICATIONS, "list", query],
    queryFn: () => unwrap(api.GET("/notifications", { params: { query } })),
    placeholderData: keepPreviousData,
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
