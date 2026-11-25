import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { CandidateListParams } from "../../_components/queries";
import { notInterestedQuery } from "./not-interested";

/** The list filters this tab sends; the view flag is always on. */
export type NotInterestedParams = Omit<CandidateListParams, "notInterested">;

/**
 * One page of the Not interested view (`GET /candidates?notInterested=true`, T-2358, D-22358) in the caller's scope; each
 * row carries its newest drop. The key starts with the module slug, so a new submission anywhere in Candidates refreshes it.
 */
export function useNotInterestedCandidates(params: NotInterestedParams) {
  return useQuery({
    queryKey: ["candidates", "not-interested", params],
    queryFn: () => unwrap(api.GET("/candidates", { params: { query: notInterestedQuery(params) } })),
    placeholderData: keepPreviousData,
  });
}
