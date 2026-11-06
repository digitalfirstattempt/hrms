"use client";

import { DEFAULT_PAGE_SIZE, EMPLOYER_CONTRIBUTION_COMPONENT_ACTION_LABEL } from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { describeDays, describeEmployerCost } from "@/lib/employer-cost";
import { useEmployerContributionChanges } from "./employer-contribution-queries";

/** History of the employer costs and their versions (D-086, T-900 D-357): who added, changed, versioned or archived which, and when. */
export function EmployerContributionChangeLog() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useEmployerContributionChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <section aria-labelledby="contribution-log-heading" className="grid gap-3">
      <h3 id="contribution-log-heading" className="text-overline text-muted-foreground uppercase">
        Change log
      </h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Adding, changing or archiving an employer cost shows here.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <span>
                  <span className="font-medium">{EMPLOYER_CONTRIBUTION_COMPONENT_ACTION_LABEL[change.action]}</span> {change.to.name} · {describeDays(change.to)}
                </span>
                <span className="text-muted-foreground">{describeEmployerCost(change.to).join(" · ")}</span>
                <span className="text-muted-foreground">
                  {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
