import { MAX_PAGE_SIZE } from "@fa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { invalidateClients } from "@/lib/query-keys";

/** Every key starts with the slug, so the save refreshes the default and its choices. */
const ONBOARDING_OWNER = "onboarding-owner";

/** The agency's default onboarding owner (`GET /onboarding-owner`, T-1715, D-2191). */
export function useDefaultOnboardingOwner() {
  return useQuery({
    queryKey: [ONBOARDING_OWNER, "default"],
    queryFn: () => unwrap(api.GET("/onboarding-owner")),
  });
}

/** Every active Owner, Manager and Team Lead, the default's choices (`GET /onboarding-owner/options`). */
export function useDefaultOnboardingOwnerOptions() {
  return useQuery({
    queryKey: [ONBOARDING_OWNER, "options"],
    queryFn: () => unwrap(api.GET("/onboarding-owner/options", { params: { query: { pageSize: MAX_PAGE_SIZE } } })),
  });
}

export function useSetDefaultOnboardingOwner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string | null) => unwrap(api.PUT("/onboarding-owner", { body: { userId } })),
    // A client left on "Agency default" shows the new person.
    onSuccess: (saved) => {
      queryClient.setQueryData([ONBOARDING_OWNER, "default"], saved);
      return invalidateClients(queryClient);
    },
  });
}
