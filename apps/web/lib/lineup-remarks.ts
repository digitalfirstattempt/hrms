import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { invalidateStageDependents } from "@/lib/query-keys";

export type SetLineupRemarkBody = components["schemas"]["SetLineupRemarkDto"];

/** Writes the remark by reference (`PATCH /submissions/:id/reference-remark`, the submission's owner only). */
export function useSetReferenceRemark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SetLineupRemarkBody }) =>
      unwrap(api.PATCH("/submissions/{id}/reference-remark", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Writes the remark by manager (`PATCH /submissions/:id/manager-remark`, the Owner and Managers only), from Lineups or Joinings (T-2515). */
export function useSetManagerRemark() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SetLineupRemarkBody }) =>
      unwrap(api.PATCH("/submissions/{id}/manager-remark", { params: { path: { id } }, body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}
