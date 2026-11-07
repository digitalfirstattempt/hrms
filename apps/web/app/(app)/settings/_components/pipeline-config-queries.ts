import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Stage } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { PIPELINE_CONFIG_KEY } from "@/lib/pipeline-config";

export type PipelineStageInput = components["schemas"]["UpdatePipelineStageDto"];

export function useUpdatePipelineStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stage, body }: { stage: Stage; body: PipelineStageInput }) =>
      unwrap(api.PUT("/pipeline-config/{stage}", { params: { path: { stage } }, body })),
    onSuccess: (data) => queryClient.setQueryData(PIPELINE_CONFIG_KEY, data),
  });
}
