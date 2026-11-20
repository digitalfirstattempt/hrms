import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationEmailStatus, NotificationKind } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type NotificationEvent = components["schemas"]["NotificationEventResponse"];
export type NotificationEventInput = components["schemas"]["SetNotificationEventDto"];

const EVENTS = "notification-events";

/** Every kind with the agency's delivery rule (`GET /notification-events`, Owner only, T-2148). */
export function useNotificationEvents() {
  return useQuery({
    queryKey: [EVENTS],
    queryFn: () => unwrap(api.GET("/notification-events")),
  });
}

export function useSetNotificationEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, body }: { kind: NotificationKind; body: NotificationEventInput }) =>
      unwrap(api.PUT("/notification-events/{kind}", { params: { path: { kind } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [EVENTS] }),
  });
}

export type NotificationEmailLogItem = components["schemas"]["NotificationEmailLogItem"];
export type NotificationEmailFilters = { kind?: NotificationKind; status?: NotificationEmailStatus; from?: string; to?: string };

/** The agency's notification email send log, newest first (`GET /notification-events/emails`, Owner only, T-2168). */
export function useNotificationEmails(page: number, pageSize: number, filters: NotificationEmailFilters) {
  return useQuery({
    queryKey: [EVENTS, "emails", page, pageSize, filters],
    queryFn: () => unwrap(api.GET("/notification-events/emails", { params: { query: { page, pageSize, ...filters } } })),
  });
}
