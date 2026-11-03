import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type DeviceSession = components["schemas"]["DeviceSessionResponse"];
export type LoginRecord = components["schemas"]["LoginRecordResponse"];
export type LoginResult = LoginRecord["result"];

/** Every key starts with the slug, so one invalidation refreshes both lists. */
const SECURITY = "session-security";

/** The caller's signed-in devices (`GET /auth/sessions`, T-867). */
export function useDeviceSessions(page: number, pageSize: number) {
  return useQuery({
    queryKey: [SECURITY, "sessions", page, pageSize],
    queryFn: () => unwrap(api.GET("/auth/sessions", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** Sign-in attempts: the caller's own, or the whole company's for the Owner (`everyone`). */
export function useLoginRecords({ everyone, result, page, pageSize }: { everyone: boolean; result: LoginResult | null; page: number; pageSize: number }) {
  const query = { page, pageSize, ...(result ? { result } : {}) };
  return useQuery({
    queryKey: [SECURITY, "records", everyone, result, page, pageSize],
    queryFn: () => unwrap(everyone ? api.GET("/login-records", { params: { query } }) : api.GET("/auth/login-records", { params: { query } })),
    placeholderData: keepPreviousData,
  });
}

export function useRevokeDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/auth/sessions/{id}/revoke", { params: { path: { id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SECURITY] }),
  });
}

export function useRevokeOtherDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/auth/sessions/revoke-others")),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SECURITY] }),
  });
}
