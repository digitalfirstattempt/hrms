"use client";

import { DEFAULT_PAGE_SIZE, PAY_COMPONENT_ACTION_LABEL } from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { describeChanges, describeRate } from "@/lib/deductions";
import type { PagedQuery, PayComponentChange } from "./pay-component-types";

/** What a row says: the component's name, then what moved (an add or archive says its rate instead). */
function ChangeLine({ change }: { change: PayComponentChange }) {
  const moved = change.action === "UPDATED" && change.from ? describeChanges(change.from, change.to) : [];
  return (
    <>
      <span>
        <span className="font-medium">{PAY_COMPONENT_ACTION_LABEL[change.action]}</span> {change.to.name}
      </span>
      {change.action === "UPDATED" ? (
        moved.map((part) => (
          <span key={part} className="text-muted-foreground">
            {part}
          </span>
        ))
      ) : (
        <span className="text-muted-foreground">{describeRate(change.to)}</span>
      )}
    </>
  );
}

/**
 * Owner-only history of a kind of pay component (deductions T-753 D-079, earnings D-083): who added, changed or archived
 * which one, and when. `noun` is "deduction" or "earning"; `useChanges` is that kind's paged query.
 */
export function PayComponentChangeLog({ noun, useChanges }: { noun: string; useChanges: (page: number, pageSize: number) => PagedQuery<PayComponentChange> }) {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <section aria-labelledby={`${noun}-log-heading`} className="grid gap-3">
      <h3 id={`${noun}-log-heading`} className="text-overline text-muted-foreground uppercase">
        Change log
      </h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Adding, changing or archiving {/^[aeiou]/.test(noun) ? "an" : "a"} {noun} shows here.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <ChangeLine change={change} />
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
