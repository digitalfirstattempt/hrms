"use client";

import { canWriteVendors } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";

const ROWS = 8;

/** `GET /vendor-recruiters/counts` (Owner and Managers). Under `DASHBOARD_KEY`, so a write marks it stale like the tiles. */
function useRecruiterVendorCounts(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "recruiter-vendor-counts"],
    queryFn: () => unwrap(api.GET("/vendor-recruiters/counts", { params: { query: { page: 1, pageSize: ROWS } } })),
    enabled,
  });
}

/**
 * Mapped vendors per recruiter (T-2046, Excel ORG-009, NEW-010): each recruiter in the caller's team with how many of
 * the caller's vendors are mapped to them (`vendors.recruiterId`), and how many are still unmapped. The API counts them
 * in the caller's vendor and people scope; this only shows them. Owner and Managers only, the roles that map vendors.
 */
export function RecruiterVendorCounts() {
  const me = useCurrentUser();
  const mayRead = canWriteVendors(me.role);
  const { data, isPending } = useRecruiterVendorCounts(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="recruiter-vendor-counts-heading">
      <h2 id="recruiter-vendor-counts-heading" className="mb-3 text-sm font-semibold">
        Vendors per recruiter
      </h2>
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Mapped vendors</p>
            <Link href="/vendors" className="shrink-0 text-xs font-medium text-primary hover:underline">
              Open vendors
            </Link>
          </div>
          {!data ? (
            <Skeleton className="mt-3 h-24 rounded-lg" />
          ) : data.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No recruiters in your team yet.</p>
          ) : (
            <ul className="mt-2 divide-y">
              {data.items.map((row) => (
                <li key={row.recruiter.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="truncate font-medium">{row.recruiter.name}</span>
                  <span className="tabular shrink-0 text-muted-foreground">
                    {row.vendorCount} {row.vendorCount === 1 ? "vendor" : "vendors"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data && (
            <p className="mt-2 text-xs text-muted-foreground">
              {data.total > data.items.length && `Showing ${data.items.length} of ${data.total} recruiters. `}
              Unmapped vendors: <span className="tabular">{data.unmappedCount}</span>
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
