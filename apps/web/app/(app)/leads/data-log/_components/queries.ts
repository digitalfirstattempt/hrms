import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";

export type DataLogEntry = components["schemas"]["DataLogEntryResponse"];
export type CreateDataLogEntryBody = components["schemas"]["CreateDataLogEntryDto"];
export type UpdateDataLogEntryBody = components["schemas"]["UpdateDataLogEntryDto"];
export type DataLogListParams = NonNullable<operations["DataLogController_list"]["parameters"]["query"]>;

/** Starts with the Leads slug (this is a screen of Leads), so a Leads write elsewhere never needs to know about it. */
const DATA_LOG = ["leads", "data-log"] as const;

/** One page of data-log rows (`GET /data-log`). The previous page stays on screen while the next loads. */
export function useDataLog(params: DataLogListParams) {
  return useQuery({
    queryKey: [...DATA_LOG, "list", params],
    queryFn: () => unwrap(api.GET("/data-log", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateDataLogEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDataLogEntryBody) => unwrap(api.POST("/data-log", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DATA_LOG }),
  });
}

export function useUpdateDataLogEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateDataLogEntryBody }) => unwrap(api.PATCH("/data-log/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DATA_LOG }),
  });
}

/** Archives a row (`POST /data-log/:id/archive`). There is no unarchive. */
export function useArchiveDataLogEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/data-log/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DATA_LOG }),
  });
}
