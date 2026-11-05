import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CANDIDATE_FIELDS } from "@/lib/candidate-fields";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type CandidateFieldCreate = components["schemas"]["CreateCandidateFieldDto"];
export type CandidateFieldUpdate = components["schemas"]["UpdateCandidateFieldDto"];

/** The list read is `useCandidateFields` in `lib/candidate-fields.ts` (Candidates reads it too); every write refreshes it. */
export function useCreateCandidateField() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CandidateFieldCreate) => unwrap(api.POST("/candidate-fields", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATE_FIELDS] }),
  });
}

export function useUpdateCandidateField() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CandidateFieldUpdate }) => unwrap(api.PATCH("/candidate-fields/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATE_FIELDS] }),
  });
}

export function useArchiveCandidateField() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/candidate-fields/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [CANDIDATE_FIELDS] }),
  });
}
