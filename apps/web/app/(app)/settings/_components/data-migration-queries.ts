import type { DataMigrationEntity } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type MigrationPreview = components["schemas"]["MigrationPreviewResponse"];
export type MigrationResult = components["schemas"]["MigrationResultResponse"];
export type MigrationRow = components["schemas"]["MigrationRowResponse"];
export type MigrationRun = components["schemas"]["MigrationRunResponse"];
export type MigrationSummaryItem = components["schemas"]["MigrationSummaryItem"];

/** Every key starts with the slug, so one invalidation refreshes the summary and the run list. */
const MIGRATION = "data-migration";

export function useMigrationSummary() {
  return useQuery({
    queryKey: [MIGRATION, "summary"],
    queryFn: () => unwrap(api.GET("/data-migration/summary")),
  });
}

export function useMigrationRuns(page: number, pageSize: number) {
  return useQuery({
    queryKey: [MIGRATION, "runs", page, pageSize],
    queryFn: () => unwrap(api.GET("/data-migration/runs", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Reads a file and suggests a column mapping (`POST /data-migration/preview`, multipart). Nothing is saved. */
export function usePreviewMigration() {
  return useMutation({
    mutationFn: ({ entity, file }: { entity: DataMigrationEntity; file: File }) =>
      unwrap(
        api.POST("/data-migration/preview", {
          // The generated type only knows the fields exist; the real body is the form below. No Content-Type: the browser adds the boundary.
          body: { file: "", entity },
          bodySerializer: () => {
            const form = new FormData();
            form.append("entity", entity);
            form.append("file", file);
            return form;
          },
        }),
      ),
  });
}

export type MigrationInput = { entity: DataMigrationEntity; file: File; mapping: Record<string, string>; customMapping?: Record<string, string>; consentSource?: string; validateOnly: boolean; updateExisting?: boolean };

/** Imports (or, with `validateOnly`, checks) the file (`POST /data-migration/import`). Failed rows come back in the result, not as an error. */
export function useRunMigration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entity, file, mapping, customMapping, consentSource, validateOnly, updateExisting }: MigrationInput) =>
      unwrap(
        api.POST("/data-migration/import", {
          body: { file: "", entity, mapping: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("entity", entity);
            form.append("mapping", JSON.stringify(mapping));
            if (customMapping && Object.keys(customMapping).length > 0) form.append("customMapping", JSON.stringify(customMapping));
            if (consentSource) form.append("consentSource", consentSource);
            form.append("validateOnly", String(validateOnly));
            if (updateExisting) form.append("updateExisting", "true");
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSuccess: (result) => (result.validateOnly ? undefined : queryClient.invalidateQueries()),
  });
}

/** The reconciliation report of one saved import as a CSV blob. */
export function useMigrationReport() {
  return useMutation({
    mutationFn: (id: string) => unwrap(api.GET("/data-migration/runs/{id}/report", { params: { path: { id } }, parseAs: "blob" })),
  });
}

/**
 * Takes one import back (`POST /data-migration/runs/:id/undo`, T-1031, Owner only): its records are archived and their old ids are free
 * for the same file again. Every list that shows clients, jobs or candidates is stale afterwards, so everything refreshes.
 */
export function useUndoMigrationRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => unwrap(api.POST("/data-migration/runs/{id}/undo", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => queryClient.invalidateQueries(),
    // A refusal such as "already undone" means the row on screen is stale: reload the history so its button goes.
    onError: () => queryClient.invalidateQueries({ queryKey: [MIGRATION] }),
  });
}
