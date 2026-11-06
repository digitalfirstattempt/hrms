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

export type MigrationInput = { entity: DataMigrationEntity; file: File; mapping: Record<string, string>; consentSource?: string; validateOnly: boolean };

/** Imports (or, with `validateOnly`, checks) the file (`POST /data-migration/import`). Failed rows come back in the result, not as an error. */
export function useRunMigration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entity, file, mapping, consentSource, validateOnly }: MigrationInput) =>
      unwrap(
        api.POST("/data-migration/import", {
          body: { file: "", entity, mapping: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("entity", entity);
            form.append("mapping", JSON.stringify(mapping));
            if (consentSource) form.append("consentSource", consentSource);
            form.append("validateOnly", String(validateOnly));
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
