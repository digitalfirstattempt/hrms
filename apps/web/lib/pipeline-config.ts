import { useQuery } from "@tanstack/react-query";
import { api } from "./api/client";
import { unwrap } from "./api/errors";
import type { components } from "./api/schema";

export type PipelineStageRule = components["schemas"]["PipelineStageRuleResponse"];

/** Key of the agency's pipeline rules; the Settings section writes it, the board and move dialog read it. */
export const PIPELINE_CONFIG_KEY = ["pipeline-config"] as const;

/** The agency's rule for every stage (`GET /pipeline-config`, one row per stage). Names, switched-off stages, allowed sources and required checks (T-836, D-662). */
export function usePipelineConfig() {
  return useQuery({
    queryKey: PIPELINE_CONFIG_KEY,
    queryFn: () => unwrap(api.GET("/pipeline-config")),
    staleTime: 60_000,
  });
}
