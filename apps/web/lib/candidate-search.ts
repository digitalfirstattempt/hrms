import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Candidates the ⌘K palette lists under the modules. */
export const CANDIDATE_SEARCH_LIMIT = 8;

/** Shortest search text sent to the API. */
export const CANDIDATE_SEARCH_MIN_LENGTH = 2;

/**
 * Candidates matching `q` by name, phone, email, company or code (`GET /candidates?q=`, T-769), for the ⌘K palette. The API applies the
 * caller's data scope, so a Recruiter only gets their own. Its key starts with the module slug, so a candidate write refreshes it.
 */
export function useCandidateSearch(q: string, enabled: boolean) {
  return useQuery({
    queryKey: ["candidates", "search", q],
    queryFn: () => unwrap(api.GET("/candidates", { params: { query: { q, pageSize: CANDIDATE_SEARCH_LIMIT } } })),
    enabled: enabled && q.length >= CANDIDATE_SEARCH_MIN_LENGTH,
  });
}
