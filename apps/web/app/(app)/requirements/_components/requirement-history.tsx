"use client";

import { REQUIREMENT_ASSIGNMENT_ACTION_LABEL, ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useAssignmentChanges } from "./queries";

/** Who was put on and taken off this requirement and by whom, newest first. A removed person is only here (D-062). */
export function RequirementHistory({ requirementId }: { requirementId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useAssignmentChanges(requirementId, page);
  return (
    <section aria-labelledby="assignment-history" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="assignment-history" className="text-overline text-muted-foreground uppercase">
        Assignment history
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No changes recorded. Putting someone on this requirement, or taking them off, will show here.
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={change.action === "ASSIGNED" ? "success" : "neutral"}>
                    {REQUIREMENT_ASSIGNMENT_ACTION_LABEL[change.action]}
                  </StatusBadge>
                  <span className="font-medium">{change.user.name}</span>
                  <span className="text-muted-foreground">{ROLE_LABEL[change.user.role]}</span>
                </span>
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
