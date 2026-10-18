import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type Shift = components["schemas"]["ShiftResponse"];
export type ShiftInput = components["schemas"]["CreateShiftDto"];
export type ShiftPatch = components["schemas"]["UpdateShiftDto"];

/** Every key starts with the slug, so one invalidation refreshes the list. */
const SHIFTS = "shifts";

/** One page of the named shifts (`GET /shifts`, Owner only). */
export function useShifts(page: number, pageSize: number) {
  return useQuery({
    queryKey: [SHIFTS, "list", page, pageSize],
    queryFn: () => unwrap(api.GET("/shifts", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useCreateShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ShiftInput) => unwrap(api.POST("/shifts", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SHIFTS] }),
  });
}

export function useUpdateShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ShiftPatch }) => unwrap(api.PATCH("/shifts/{id}", { params: { path: { id } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SHIFTS] }),
  });
}

export function useArchiveShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/shifts/{id}/archive", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SHIFTS] }),
  });
}

/** Copies a shift's times onto the chosen people. The directory shows the new shifts at once, so it is refreshed too. */
export function useAssignShift() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, userIds }: { id: string; userIds: string[] }) =>
      unwrap(api.POST("/shifts/{id}/assign", { params: { path: { id } }, body: { userIds } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["employees"] }),
  });
}
