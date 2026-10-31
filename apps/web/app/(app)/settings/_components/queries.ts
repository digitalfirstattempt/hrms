import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AppSetting = components["schemas"]["AppSettingResponse"];
export type Profile = components["schemas"]["EmployeeResponse"];

const SETTINGS = "settings";

/** Every registered setting with its current value (`GET /settings/app`, Owner only). Not paged: the registry bounds it. */
export function useAppSettings() {
  return useQuery({
    queryKey: [SETTINGS, "app"],
    queryFn: () => unwrap(api.GET("/settings/app")),
  });
}

/** Sets one setting (`PUT /settings/app/:key`). The API checks the value against the key's definition. */
export function useSetAppSetting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: AppSetting["value"] }) =>
      unwrap(api.PUT("/settings/app/{key}", { params: { path: { key } }, body: { value } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [SETTINGS, "app"] }),
  });
}

/** The signed-in person's own directory record (`GET /employees/:id`, open to every role). Starts with the employees slug, so an edit elsewhere refreshes it. */
export function useProfile(id: string) {
  return useQuery({
    queryKey: ["employees", "profile", id],
    queryFn: () => unwrap(api.GET("/employees/{id}", { params: { path: { id } } })),
  });
}
