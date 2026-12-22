"use client";

import { isRecruiter } from "@fa/shared";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { useMyVendors } from "./queries";

/**
 * A Recruiter's partner performance (T-1795, Excel ORG-009): each vendor mapped to them (T-2046) and their own submissions,
 * interviews, selections and joinings for it. The API counts them in the Recruiter's own scope; this only shows them.
 * Nothing renders for other roles, and an error shows once, in the dashboard's own banner.
 */
export function MyVendors() {
  const me = useCurrentUser();
  const mayRead = isRecruiter(me.role);
  const { data, isPending } = useMyVendors(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="my-vendors-heading">
      <h2 id="my-vendors-heading" className="mb-3 text-sm font-semibold">
        My vendors <span className="font-normal text-muted-foreground">· all time</span>
      </h2>
      <Card className="gap-0 py-0">
        <CardContent className="p-4">
          {!data ? (
            <Skeleton className="h-24 rounded-lg" />
          ) : data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No vendors are mapped to you yet.</p>
          ) : (
            <ul className="divide-y">
              {data.items.map((v) => (
                <li key={v.vendorId} className="py-2">
                  <p className="truncate text-sm font-medium">{v.name}</p>
                  <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>Applications {v.submissions}</span>
                    <span>Interviews {v.interviews}</span>
                    <span>Selected or joined now {v.selections}</span>
                    <span>Joined now {v.joinings}</span>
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
