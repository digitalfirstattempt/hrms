import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type MyOverview = components["schemas"]["MyOverviewResponse"];
export type Conversion = components["schemas"]["ConversionResponse"];

/** The signed-in person's own month (`GET /performance/me/overview`): funnel, heatmap, strengths. The API knows who is asking. */
export function useMyOverview(month: string) {
  return useQuery({
    queryKey: ["performance", "me-overview", month],
    queryFn: () => unwrap(api.GET("/performance/me/overview", { params: { query: { month } } })),
    placeholderData: keepPreviousData,
  });
}
