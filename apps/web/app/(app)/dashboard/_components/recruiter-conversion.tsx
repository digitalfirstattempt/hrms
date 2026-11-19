"use client";

import { canManage } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";

/** Recruiter-wise conversion (`GET /dashboard/recruiter-conversion`), counted and scoped by the API. */
function useRecruiterConversion(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "recruiter-conversion"],
    queryFn: () => unwrap(api.GET("/dashboard/recruiter-conversion")),
    enabled,
  });
}

/**
 * Recruiter-wise conversion (T-2152, Excel ORG-007): per recruiter, all-time live submissions, then how many reached a
 * shortlist and a selection and how many joined. It sits next to the vendor-wise funnel and uses the same steps. The API
 * picks the recruiters and the submissions the caller's scope reaches; the card only prints them. Owner and Managers.
 */
export function RecruiterConversion() {
  const me = useCurrentUser();
  const mayRead = canManage(me.role);
  const { data, isPending } = useRecruiterConversion(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="recruiter-conversion-heading">
      <h2 id="recruiter-conversion-heading" className="mb-3 text-sm font-semibold">
        Recruiter conversion
      </h2>
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          <p className="text-xs font-medium text-muted-foreground">Submitted to shortlisted, selected and joined, all time</p>
          {!data ? (
            <Skeleton className="mt-3 h-24 rounded-lg" />
          ) : data.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No recruiters in your scope yet.</p>
          ) : (
            <>
              <ul className="mt-2 divide-y">
                {data.items.map((r) => (
                  <li key={r.recruiterId} className="py-2">
                    <p className="truncate text-sm font-medium">{r.name}</p>
                    <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>Submitted {r.submitted}</span>
                      <span>Shortlisted {r.shortlisted}</span>
                      <span>Selected {r.selected}</span>
                      <span>Joined {r.joined}</span>
                    </p>
                  </li>
                ))}
              </ul>
              {data.truncated && <p className="mt-2 text-xs text-muted-foreground">Showing the first {data.items.length} recruiters by name.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
