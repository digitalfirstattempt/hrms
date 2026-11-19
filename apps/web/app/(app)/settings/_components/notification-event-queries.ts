import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationKind } from "@fa/shared";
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
