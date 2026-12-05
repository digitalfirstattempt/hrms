import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PERMISSION_TARGET_ROLES, PermissionAction, PermissionModule } from "@fa/shared";
import { PICKER_PAGE_SIZE, nextPickerPage } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type PermissionOverride = components["schemas"]["PermissionOverrideResponse"];
export type PermissionChange = components["schemas"]["PermissionChangeResponse"];

/** A role or one person: the two things an override can be for. */
export type TargetRole = (typeof PERMISSION_TARGET_ROLES)[number];
export type PermissionSubject = { role: TargetRole } | { userId: string };

/** Every key starts with the slug, so one invalidation refreshes the overrides, the history and the caller's own. */
const PERMISSIONS = "permissions";

/** Overrides of one role or person (`GET /permissions`). A subject has at most one per enforced action, so one page of 100 holds all. */
export function usePermissionOverrides(subject: PermissionSubject | null) {
  return useQuery({
    queryKey: [PERMISSIONS, "overrides", subject],
    enabled: subject !== null,
    queryFn: () => unwrap(api.GET("/permissions", { params: { query: { ...subject, pageSize: 100 } } })),
  });
}

/** The change history, newest first (`GET /permissions/changes`). */
export function usePermissionChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [PERMISSIONS, "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/permissions/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

export function useSetPermission() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PermissionSubject & { module: PermissionModule; action: PermissionAction; effect: "GRANT" | "DENY" | "DEFAULT" }) => unwrap(api.PUT("/permissions", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PERMISSIONS] }),
  });
}

/** People to pick from, by name or email (`GET /employees`), a small page at a time with the next page on scroll (T-2444a). */
export function usePermissionPeople(q: string) {
  return useInfiniteQuery({
    queryKey: [PERMISSIONS, "people", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}
