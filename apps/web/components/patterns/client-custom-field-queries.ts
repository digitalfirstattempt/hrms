import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type ClientCustomField = components["schemas"]["ClientCustomFieldResponse"];
export type ClientCustomFieldInput = components["schemas"]["CreateClientCustomFieldDto"];

const key = (clientId: string) => ["clients", clientId, "custom-submission-fields"] as const;

/**
 * A client's own submission fields (T-2457, D-22457): `GET /clients/{clientId}/custom-submission-fields`, the live ones in
 * form order (at most 20, never paged). Owner and Managers only; `enabled` keeps other roles from asking.
 */
export function useClientCustomFields(clientId: string, enabled = true) {
  return useQuery({
    queryKey: key(clientId),
    queryFn: () => unwrap(api.GET("/clients/{clientId}/custom-submission-fields", { params: { path: { clientId } } })),
    enabled,
  });
}

/**
 * A write changes the client's list and every requirement response that carries it (the put-forward forms read those),
 * including the requirement picker's pages (T-2460), so a requirement picked again carries the new question.
 */
function useRefresh(clientId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: key(clientId) });
    void queryClient.invalidateQueries({ queryKey: ["requirements"] });
    void queryClient.invalidateQueries({ queryKey: ["requirement-picker"] });
  };
}

export function useCreateClientCustomField(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (body: ClientCustomFieldInput) => unwrap(api.POST("/clients/{clientId}/custom-submission-fields", { params: { path: { clientId } }, body })),
    onSuccess: refresh,
  });
}

export function useUpdateClientCustomField(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<ClientCustomFieldInput> }) =>
      unwrap(api.PATCH("/clients/{clientId}/custom-submission-fields/{id}", { params: { path: { clientId, id } }, body })),
    onSuccess: refresh,
  });
}

export function useArchiveClientCustomField(clientId: string) {
  const refresh = useRefresh(clientId);
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/clients/{clientId}/custom-submission-fields/{id}/archive", { params: { path: { clientId, id } }, body: {} })),
    onSuccess: refresh,
  });
}
