"use client";

import { DEDUCTION_COMPONENT_ACTION_LABEL, DEFAULT_PAGE_SIZE } from "@fa/shared";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { describeChanges, describeRate } from "@/lib/deductions";
import { useDeductionChanges, type DeductionChange } from "./deduction-queries";

/** What a row says: the component's name, then what moved (an add or archive says its rate instead). */
function ChangeLine({ change }: { change: DeductionChange }) {
  const moved = change.action === "UPDATED" && change.from ? describeChanges(change.from, change.to) : [];
  return (
    <>
      <span>
        <span className="font-medium">{DEDUCTION_COMPONENT_ACTION_LABEL[change.action]}</span> {change.to.name}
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

/** Owner-only history of the deduction components: who added, changed or archived which one, and when (T-753, D-079). */
export function DeductionChangeLog() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useDeductionChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <section aria-labelledby="deduction-log-heading" className="grid gap-3">
      <h3 id="deduction-log-heading" className="text-overline text-muted-foreground uppercase">
        Change log
      </h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Adding, changing or archiving a deduction shows here.</p>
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
