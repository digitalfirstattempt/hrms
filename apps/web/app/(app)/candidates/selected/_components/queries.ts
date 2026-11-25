import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { operations } from "@/lib/api/schema";
import { selectedQuery } from "./selected";

/** The list filters this tab sends; the stage is always Selected. */
export type SelectedParams = Omit<NonNullable<operations["SubmissionsController_list"]["parameters"]["query"]>, "stage" | "candidateId" | "origin">;

/**
 * One page of submissions at stage Selected in the caller's scope (`GET /submissions?stage=SELECTED`, T-2360, D-22360).
 * Joined is its own stage, so a joined candidate never shows here. The key starts with the module slug, so a stage move
 * anywhere in Candidates refreshes it.
 */
export function useSelectedSubmissions(params: SelectedParams) {
  return useQuery({
    queryKey: ["candidates", "selected", params],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: selectedQuery(params) } })),
    placeholderData: keepPreviousData,
  });
}
