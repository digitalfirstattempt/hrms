import { CANDIDATE_FIELDS_MAX, MAX_PAGE_SIZE } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type CandidateField = components["schemas"]["CandidateFieldResponse"];

/** First segment of every candidate-field query key, so the Settings writes refresh the candidate form's read. */
export const CANDIDATE_FIELDS = "candidate-fields";

/**
 * The live custom candidate fields, in the order the Owner added them (`GET /candidate-fields`; T-845, F-112). Read by
 * Settings (to manage them) and by Candidates (to fill them in), so it lives here. The API allows at most
 * `CANDIDATE_FIELDS_MAX` live fields, which fit one page.
 */
export function useCandidateFields(enabled = true) {
  return useQuery({
    queryKey: [CANDIDATE_FIELDS, "list"],
    queryFn: () => unwrap(api.GET("/candidate-fields", { params: { query: { page: 1, pageSize: Math.min(CANDIDATE_FIELDS_MAX, MAX_PAGE_SIZE) } } })),
    enabled,
  });
}
