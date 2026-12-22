import type { DeploymentStatus } from "@fa/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { invalidateEmployees } from "@/lib/query-keys";

export type BulkExitBody = components["schemas"]["BulkExitDeploymentsDto"];
export type BulkExitResponse = components["schemas"]["BulkExitResponse"];

/** Under the employees slug, so the lifecycle forms (which invalidate it) refresh this list too. */
const KEY = ["employees", "client-deployments"] as const;

/** One page of a client's deployments, optionally of one status (`GET /deployments?clientId`, T-1094). */
export function useClientDeployments(clientId: string, status: DeploymentStatus | undefined, page: number, pageSize: number) {
  return useQuery({
    queryKey: [...KEY, clientId, { status, page, pageSize }],
    queryFn: () => unwrap(api.GET("/deployments", { params: { query: { clientId, status, page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Exits several deployments with one day and reason (`POST /deployments/bulk-exit`, Owner and Manager, D-1107). */
export function useBulkExit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkExitBody) => unwrap(api.POST("/deployments/bulk-exit", { body })),
    onSuccess: () => invalidateEmployees(queryClient),
  });
}
