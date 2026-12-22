"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { useState } from "react";
import { AGENCY_ACCESS_KEY } from "@/lib/agency-access";
import { ApiError, isAgencyBlocked, isOutsideShift } from "@/lib/api/errors";
import { DASHBOARD_KEY, REPORTS_KEY, SUGGESTIONS_KEY } from "@/lib/query-keys";
import { SESSION_KEY } from "@/lib/session";
import { VENDOR_PORTAL, VENDOR_SESSION_KEY } from "@/lib/vendor-session";

// A 4xx will not change on retry; only network and server errors are retried.
function shouldRetry(failureCount: number, error: unknown) {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 2;
}

// A 401 on any query or mutation (other than the session query itself) means the session ended:
// re-check it, and SessionGate sends the user to /login. An OUTSIDE_SHIFT 403 (D-028) re-checks it
// too, and SessionGate shows the shift message instead of the app. The vendor portal (T-701,
// D-041) has a session of its own: a query under its slug re-checks the vendor session, and
// VendorGate sends the vendor to /vendor/login. A mutation has no key, so it re-checks both; only
// the session query that is on screen refetches.
function endSessionOn401(queryClient: QueryClient, error: unknown, queryKey?: QueryKey) {
  // A plan that ran out (T-826, D-750): the banner or full-screen message re-reads the access state; the session stays.
  if (isAgencyBlocked(error)) {
    void queryClient.invalidateQueries({ queryKey: AGENCY_ACCESS_KEY });
    return;
  }
  const ended = (error instanceof ApiError && error.status === 401) || isOutsideShift(error);
  if (!ended) return;
  const slug = queryKey?.[0];
  if (slug === SESSION_KEY[0]) return;
  if (slug === VENDOR_PORTAL) {
    if (queryKey?.[1] !== VENDOR_SESSION_KEY[1]) void queryClient.invalidateQueries({ queryKey: VENDOR_SESSION_KEY });
    return;
  }
  void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
  if (!queryKey) void queryClient.invalidateQueries({ queryKey: VENDOR_SESSION_KEY });
}

/** The one `QueryClient` of the app: defaults, 401 handling and the dashboard refresh after a write. Exported for its unit test. */
export function createQueryClient() {
  const queryClient: QueryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: shouldRetry } },
    queryCache: new QueryCache({ onError: (error, query) => endSessionOn401(queryClient, error, query.queryKey) }),
    // Any successful write may change a dashboard or report number, so both are marked stale after every one (T-718, T-2507).
    // The dashboard refetches while mounted. Reports are read again when next opened: what is written while one is on
    // screen (a saved filter, a reminder marked as read) does not change its numbers.
    mutationCache: new MutationCache({
      onError: (error) => endSessionOn401(queryClient, error),
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: DASHBOARD_KEY });
        void queryClient.invalidateQueries({ queryKey: REPORTS_KEY, refetchType: "none" });
        // Written by fixed rules, the "Focus today" card counts live records. Written by the AI it is kept for the day.
        void queryClient.invalidateQueries({
          queryKey: SUGGESTIONS_KEY,
          predicate: (query) => (query.state.data as { source?: string } | undefined)?.source === "RULES",
        });
      },
    }),
  });
  return queryClient;
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(createQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
