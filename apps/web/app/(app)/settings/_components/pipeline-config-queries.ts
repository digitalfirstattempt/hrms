import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Stage } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { CUSTOM_STAGES_KEY, PIPELINE_CONFIG_KEY } from "@/lib/pipeline-config";

export type PipelineStageInput = components["schemas"]["UpdatePipelineStageDto"];
export type CreateCustomStageInput = components["schemas"]["CreateCustomStageDto"];
export type ReorderCustomStagesInput = components["schemas"]["ReorderCustomStagesDto"];

/** The board's keys (columns, open card, history), which print a custom stage's name. */
const BOARD_KEY = ["candidates", "pipeline"] as const;

export function useUpdatePipelineStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stage, body }: { stage: Stage; body: PipelineStageInput }) =>
      unwrap(api.PUT("/pipeline-config/{stage}", { params: { path: { stage } }, body })),
    onSuccess: (data) => queryClient.setQueryData(PIPELINE_CONFIG_KEY, data),
  });
}

/** After a custom stage write: the list, and the board when a name it prints changed or a column left. */
function refreshCustomStages(queryClient: QueryClient, board: boolean) {
  if (board) void queryClient.invalidateQueries({ queryKey: BOARD_KEY });
  return queryClient.invalidateQueries({ queryKey: CUSTOM_STAGES_KEY });
}

/** Adds a custom stage at the end of its kind (`POST /pipeline-config/custom-stages`, T-2456a). Owner only (API). */
export function useCreateCustomStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCustomStageInput) => unwrap(api.POST("/pipeline-config/custom-stages", { body })),
    onSuccess: () => refreshCustomStages(queryClient, false),
  });
}

/** Renames a custom stage (`PATCH /pipeline-config/custom-stages/:id`); cards and the history print the new name. */
export function useRenameCustomStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) =>
      unwrap(api.PATCH("/pipeline-config/custom-stages/{id}", { params: { path: { id } }, body: { label } })),
    onSuccess: () => refreshCustomStages(queryClient, true),
  });
}

/** Sets the order of every live custom stage of one kind (`POST /pipeline-config/custom-stages/reorder`). */
export function useReorderCustomStages() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ReorderCustomStagesInput) => unwrap(api.POST("/pipeline-config/custom-stages/reorder", { body })),
    onSuccess: () => refreshCustomStages(queryClient, false),
  });
}

/** Archives an empty custom stage (`POST /pipeline-config/custom-stages/:id/archive`); 409 `CUSTOM_STAGE_IN_USE` while used. */
export function useArchiveCustomStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/pipeline-config/custom-stages/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => refreshCustomStages(queryClient, true),
  });
}
