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
import { formatPercent } from "../../vendors/_components/format";

const ROWS = 5;

/** The vendors with the most candidates supplied (`GET /vendors/performance`), so the card never disagrees with that page. */
function useVendorFunnel(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "vendor-funnel"],
    queryFn: () => unwrap(api.GET("/vendors/performance", { params: { query: { sort: "-supplied", page: 1, pageSize: ROWS } } })),
    enabled,
  });
}

/**
 * Vendor assignment and conversion (T-1694, Excel NEW-008, ORG-009): per vendor, the jobs shared with it and how many it
 * accepted (the vendor sheet's Assigned requirements and the vendor's answers), then its all-time funnel from supplied
 * through shortlisted and selected (T-2047) to placed. Every number is the Vendor performance page's own row; the API
 * scopes it. Owner and Managers only, the roles that share jobs with vendors.
 */
export function VendorFunnel() {
  const me = useCurrentUser();
  const mayRead = canWriteVendors(me.role);
  const { data, isPending } = useVendorFunnel(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="vendor-funnel-heading">
      <h2 id="vendor-funnel-heading" className="mb-3 text-sm font-semibold">
        Vendor assignment and conversion
      </h2>
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Top vendors by candidates supplied, all time</p>
            <Link href="/vendors/performance" className="shrink-0 text-xs font-medium text-primary hover:underline">
              Open vendor performance
            </Link>
          </div>
          {!data ? (
            <Skeleton className="mt-3 h-24 rounded-lg" />
          ) : data.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No vendors yet.</p>
          ) : (
            <ul className="mt-2 divide-y">
              {data.items.map((v) => (
                <li key={v.id} className="py-2">
                  <p className="truncate text-sm font-medium">{v.name}</p>
                  <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>Jobs shared {v.jobsShared}</span>
                    <span>Accepted {v.jobsAccepted}</span>
                    <span>Supplied {v.supplied}</span>
                    <span>Submitted {v.submitted}</span>
                    <span>Shortlisted {v.shortlisted}</span>
                    <span>Ever selected {v.selected}</span>
                    <span>Placed {v.placed}</span>
                    <span>Success {formatPercent(v.successPercent)}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
