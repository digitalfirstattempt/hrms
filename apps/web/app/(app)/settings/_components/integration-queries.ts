import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WebhookDeliveryStatus } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Integration = components["schemas"]["IntegrationResponse"];
export type IntegrationSecret = components["schemas"]["IntegrationSecretResponse"];
export type IntegrationInput = components["schemas"]["CreateIntegrationDto"];
export type WebhookDelivery = components["schemas"]["WebhookDeliveryResponse"];

/** Every key starts with the slug, so one invalidation refreshes the list, its counts and the deliveries. */
const INTEGRATIONS = "integrations";

/** One page of live integrations (`GET /integrations`, T-872). */
export function useIntegrations(page: number, pageSize: number) {
  return useQuery({
    queryKey: [INTEGRATIONS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/integrations", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** One integration's deliveries, newest first, optionally one status. */
export function useDeliveries(id: string, page: number, pageSize: number, status: WebhookDeliveryStatus | "") {
  return useQuery({
    queryKey: [INTEGRATIONS, "deliveries", id, page, pageSize, status],
    queryFn: () =>
      unwrap(api.GET("/integrations/{id}/deliveries", { params: { path: { id }, query: { page, pageSize, ...(status ? { status } : {}) } } })),
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [INTEGRATIONS] });
}

export function useCreateIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: IntegrationInput) => unwrap(api.POST("/integrations", { body })),
    onSuccess: invalidate,
  });
}

export function useUpdateIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: IntegrationInput }) => unwrap(api.PATCH("/integrations/{id}", { params: { path: { id } }, body })),
    onSuccess: invalidate,
  });
}

export function useSetIntegrationActive() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      unwrap(api.POST(active ? "/integrations/{id}/resume" : "/integrations/{id}/pause", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useArchiveIntegration() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/integrations/{id}/archive", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useRotateSecret() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/integrations/{id}/rotate-secret", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useSendTest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/integrations/{id}/test", { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}

export function useRetryDelivery() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, deliveryId }: { id: string; deliveryId: string }) =>
      unwrap(api.POST("/integrations/{id}/deliveries/{deliveryId}/retry", { params: { path: { id, deliveryId } } })),
    onSuccess: invalidate,
  });
}
