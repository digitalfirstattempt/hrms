import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Every key of this module starts with this, so a grant or revoke refreshes the people and the change list. */
const KEY = "platform-admins";

/** The active Owners of the platform agency and whether each is a platform admin (`GET /platform/admins`, T-1510). */
export function usePlatformAdmins() {
  return useQuery({
    queryKey: [KEY, "people"],
    queryFn: () => unwrap(api.GET("/platform/admins")),
  });
}

/** Every grant and revoke, newest first, one page (`GET /platform/admins/changes`, T-1611). */
export function usePlatformAdminChanges(page: number) {
  return useQuery({
    queryKey: [KEY, "changes", page],
    queryFn: () => unwrap(api.GET("/platform/admins/changes", { params: { query: { page } } })),
    placeholderData: keepPreviousData,
  });
}

export function useSetPlatformAdmin(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { platformAdmin: boolean; note?: string | null }) =>
      unwrap(api.PUT("/platform/admins/{userId}", { params: { path: { userId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
