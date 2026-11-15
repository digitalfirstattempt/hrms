"use client";

import { isRecruiter } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";

/** `GET /dashboard/my-vendors` (Recruiter only). Under `DASHBOARD_KEY`, so a write marks it stale like the tiles. */
function useMyVendors(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "my-vendors"],
    queryFn: () => unwrap(api.GET("/dashboard/my-vendors")),
    enabled,
  });
}

/**
 * A Recruiter's partner performance (T-1795, Excel ORG-009): each vendor they work with and their own submissions,
 * interviews, selections and joinings for it. The API counts them in the Recruiter's own scope; this only shows them.
 * Nothing renders for other roles, and an error shows once, in the dashboard's own banner.
 */
export function MyVendors() {
  const me = useCurrentUser();
  const mayRead = isRecruiter(me.role);
  const { data, isPending } = useMyVendors(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="my-vendors-heading" className="my-6">
      <h2 id="my-vendors-heading" className="mb-3 text-sm font-semibold">
        My vendors
      </h2>
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          {!data ? (
            <Skeleton className="h-24 rounded-lg" />
          ) : data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No vendors are shared on your jobs yet.</p>
          ) : (
            <ul className="divide-y">
              {data.items.map((v) => (
                <li key={v.vendorId} className="py-2">
                  <p className="truncate text-sm font-medium">{v.name}</p>
                  <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>Submissions {v.submissions}</span>
                    <span>Interviews {v.interviews}</span>
                    <span>Selections {v.selections}</span>
                    <span>Joinings {v.joinings}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
          {data?.truncated && <p className="mt-2 text-xs text-muted-foreground">Showing the first vendors only.</p>}
        </CardContent>
      </Card>
    </section>
  );
}
