import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { useRefreshAgencyScreens } from "@/lib/platform-agencies";
import type { operations } from "@/lib/api/schema";

export type AgencyRegistrationParams = NonNullable<operations["AgencyRegistrationsController_list"]["parameters"]["query"]>;

/** Every key of this module starts with this, so a decision refreshes the list and the open sheet. */
const KEY = "agency-registrations";

export function useAgencyRegistrations(params: AgencyRegistrationParams, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "list", params],
    queryFn: () => unwrap(api.GET("/agency-registrations", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useAgencyRegistration(id: string | null) {
  return useQuery({
    queryKey: [KEY, "one", id],
    queryFn: () => unwrap(api.GET("/agency-registrations/{id}", { params: { path: { id: id ?? "" } } })),
    enabled: id !== null,
  });
}

export function useApproveAgencyRegistration(id: string) {
  const refresh = useRefreshAgencyScreens();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/agency-registrations/{id}/approve", { params: { path: { id } } })),
    onSuccess: refresh,
  });
}

export function useRejectAgencyRegistration(id: string) {
  const refresh = useRefreshAgencyScreens();
  return useMutation({
    mutationFn: (reason: string) => unwrap(api.POST("/agency-registrations/{id}/reject", { params: { path: { id } }, body: { reason } })),
    onSuccess: refresh,
  });
}
