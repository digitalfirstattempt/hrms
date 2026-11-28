import type { CustomFieldEntity } from "@fa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { CUSTOM_FIELDS } from "@/lib/custom-field-list";

export type CustomFieldCreate = components["schemas"]["CreateCustomFieldDto"];
export type CustomFieldUpdate = components["schemas"]["UpdateCustomFieldDto"];

/** The list read is `useCustomFields` in `lib/custom-field-list.ts` (forms read it too); every write refreshes it. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [CUSTOM_FIELDS] });
}

export function useCreateCustomField() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: CustomFieldCreate) => unwrap(api.POST("/custom-fields", { body })),
    onSuccess: refresh,
  });
}

export function useUpdateCustomField() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CustomFieldUpdate }) => unwrap(api.PATCH("/custom-fields/{id}", { params: { path: { id } }, body })),
    onSuccess: refresh,
  });
}

export function useArchiveCustomField() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/custom-fields/{id}/archive", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

export function useRestoreCustomField() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/custom-fields/{id}/restore", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

/** Save a new order: `ids` is every live field of the kind, once each. */
export function useReorderCustomFields() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ entity, ids }: { entity: CustomFieldEntity; ids: string[] }) => unwrap(api.POST("/custom-fields/reorder", { body: { entity, ids } })),
    onSuccess: refresh,
  });
}
