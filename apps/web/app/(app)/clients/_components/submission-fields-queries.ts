import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";
import type { components } from "@/lib/api/schema";

export type SetSubmissionFieldsBody = components["schemas"]["SetClientSubmissionFieldsDto"];

/**
 * Replaces the extra candidate fields a client requires before a submission (`PUT /clients/{clientId}/submission-fields`, T-2316).
 * The current list is on the client record (`requiredSubmissionFields`), so the write refreshes every `clients` key (T-2322).
 */
export function useSetClientSubmissionFields(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetSubmissionFieldsBody) => unwrap(api.PUT("/clients/{clientId}/submission-fields", { params: { path: { clientId } }, body })),
    onSuccess: () => invalidateClients(queryClient),
  });
}
