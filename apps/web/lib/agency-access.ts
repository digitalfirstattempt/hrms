import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type AgencyAccess = components["schemas"]["AgencyAccessResponse"];

/** Query key of the agency's access state (T-826, D-750). A subscription write and a blocked request refresh it. */
export const AGENCY_ACCESS_KEY = ["subscription", "access"] as const;

/** The agency's access state (`GET /subscription/access`), for every signed-in role; the shell shows a banner or a message. */
export function useAgencyAccess() {
  return useQuery({
    queryKey: AGENCY_ACCESS_KEY,
    queryFn: () => unwrap(api.GET("/subscription/access")),
    refetchInterval: 10 * 60_000,
  });
}
