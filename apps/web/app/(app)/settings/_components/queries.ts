import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AppSetting = components["schemas"]["AppSettingResponse"];
export type Profile = components["schemas"]["EmployeeResponse"];

const SETTINGS = "settings";

/**
 * Every registered setting with its current value (`GET /settings/app`, Owner only). Not paged: the registry bounds it.
 * `enabled` false skips the request, so a page outside Settings asks only for the Owner (the client form, T-2347a).
 */
export function useAppSettings(enabled = true) {
  return useQuery({
    queryKey: [SETTINGS, "app"],
    queryFn: () => unwrap(api.GET("/settings/app")),
    enabled,
  });
}

/**
 * The two line-up settings (`GET /settings/app/lineup`, T-2309, D-22309): open to the Owner and Managers, who may
 * change exactly these keys. Under `[settings, app]`, so `useSetAppSetting` refreshes it.
 */
export function useLineupSettings(enabled: boolean) {
  return useQuery({
    queryKey: [SETTINGS, "app", "lineup"],
    queryFn: () => unwrap(api.GET("/settings/app/lineup")),
    enabled,
  });
}

/**
 * One setting's changes, newest first, with the value before and after each (`GET /settings/app/:key/changes`,
 * T-2154, T-2212). Read only while the row's list is open; under `[settings, app]`, so a save refreshes it.
 */
export function useAppSettingChanges(key: string, page: number, pageSize: number, enabled: boolean) {
  return useQuery({
    queryKey: [SETTINGS, "app", "changes", key, page, pageSize],
    queryFn: () => unwrap(api.GET("/settings/app/{key}/changes", { params: { path: { key }, query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Sets one setting (`PUT /settings/app/:key`). The API checks the value against the key's definition. */
export function useSetAppSetting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: AppSetting["value"] }) =>
      unwrap(api.PUT("/settings/app/{key}", { params: { path: { key } }, body: { value } })),
    // The invoice rate and prefix (T-857) show on the Company details panel and the raise sheet, which are
    // other modules' queries under the `invoices` prefix: a save here must refresh them (change both sides).
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [SETTINGS, "app"] }),
        queryClient.invalidateQueries({ queryKey: ["invoices", "company-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["invoices", "billable"] }),
        // The line-up statuses decide what the Interviews line-up counts and sheet show (T-2309).
        queryClient.invalidateQueries({ queryKey: ["interviews"] }),
      ]),
  });
}

/** The signed-in person's own directory record (`GET /employees/:id`, open to every role). Starts with the employees slug, so an edit elsewhere refreshes it. */
export function useProfile(id: string) {
  return useQuery({
    queryKey: ["employees", "profile", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id } } })),
  });
}
