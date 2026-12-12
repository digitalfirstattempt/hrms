import { useQuery } from "@tanstack/react-query";
import { stageName, type Stage } from "@fa/shared";
import { useCallback } from "react";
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

/**
 * The name every screen prints for a stage: the agency's (`GET /pipeline-config`), else the default name while it loads (T-836a).
 * Returns one stable function per config, so it is safe in effect and memo dependencies.
 */
export function useStageName(): (stage: Stage) => string {
  const items = usePipelineConfig().data?.items;
  return useCallback((stage: Stage) => stageName(items, stage), [items]);
}

export type CustomStage = components["schemas"]["CustomStageResponse"];

/** Key of the agency's custom stages (T-2456a); under `PIPELINE_CONFIG_KEY`, so refreshing the rules refreshes them too. */
export const CUSTOM_STAGES_KEY = [...PIPELINE_CONFIG_KEY, "custom-stages"] as const;

/**
 * The agency's live custom stages, every kind (`GET /pipeline-config/custom-stages`, T-2456, D-22456). Not paged: at most
 * `CUSTOM_STAGES_MAX`. The board builds its columns from these and the rules (`boardColumns`), Settings edits them.
 */
export function useCustomStages() {
  return useQuery({
    queryKey: CUSTOM_STAGES_KEY,
    queryFn: () => unwrap(api.GET("/pipeline-config/custom-stages")),
    staleTime: 60_000,
  });
}
