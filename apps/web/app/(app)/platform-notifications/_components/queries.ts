import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationKind } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

const KEY = "platform-notification-events";

/** Every bell kind and whether the platform lets it be sent (`GET /platform/notification-events`, T-1633). */
export function usePlatformNotificationEvents() {
  return useQuery({
    queryKey: [KEY],
    queryFn: () => unwrap(api.GET("/platform/notification-events")),
  });
}

export function useSetPlatformNotificationEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: NotificationKind; enabled: boolean }) =>
      unwrap(api.PUT("/platform/notification-events/{kind}", { params: { path: { kind: v.kind } }, body: { enabled: v.enabled } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
