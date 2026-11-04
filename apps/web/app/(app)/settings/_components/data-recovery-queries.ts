import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BuilderDataset } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type DataExport = components["schemas"]["DataExportResponse"];
export type DataBackup = components["schemas"]["DataBackupResponse"];
export type RestoreTest = components["schemas"]["RestoreTestResponse"];

/** Every key starts with the slug, so one invalidation refreshes all three histories. */
const RECOVERY = "data-recovery";

export function useDataExports(page: number, pageSize: number) {
  return useQuery({
    queryKey: [RECOVERY, "exports", page, pageSize],
    queryFn: () => unwrap(api.GET("/data-recovery/exports", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useDataBackups(page: number, pageSize: number) {
  return useQuery({
    queryKey: [RECOVERY, "backups", page, pageSize],
    queryFn: () => unwrap(api.GET("/data-recovery/backups", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useRestoreTests(page: number, pageSize: number) {
  return useQuery({
    queryKey: [RECOVERY, "restore-tests", page, pageSize],
    queryFn: () => unwrap(api.GET("/data-recovery/restore-tests", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** The CSV of one dataset (`GET /data-recovery/exports/:dataset`); the export is recorded, so the history refreshes. */
export function useExportDataset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dataset, from, to }: { dataset: BuilderDataset; from?: string; to?: string }) =>
      unwrap(api.GET("/data-recovery/exports/{dataset}", { params: { path: { dataset }, query: { from, to } }, parseAs: "blob" })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [RECOVERY] }),
  });
}

export function useRunBackup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/data-recovery/backups")),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [RECOVERY] }),
  });
}

export function useRunRestoreTest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (backupId: string) => unwrap(api.POST("/data-recovery/backups/{id}/restore-tests", { params: { path: { id: backupId } } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [RECOVERY] }),
  });
}
