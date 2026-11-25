import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type PartnerApplication = components["schemas"]["SubmissionResponse"];

/** The list filters this tab sends; the source is always the vendor one. */
export type PartnerApplicationParams = Omit<NonNullable<operations["SubmissionsController_list"]["parameters"]["query"]>, "origin" | "candidateId">;

/**
 * One page of vendor-sent submissions in the caller's scope (`GET /submissions?origin=VENDOR`, T-2359, D-22359). The key
 * starts with the module slug, so a stage move anywhere in Candidates refreshes it.
 */
export function usePartnerApplications(params: PartnerApplicationParams) {
  return useQuery({
    queryKey: ["candidates", "partner-applications", params],
    queryFn: () => unwrap(api.GET("/submissions", { params: { query: { ...params, origin: "VENDOR" } } })),
    placeholderData: keepPreviousData,
  });
}
