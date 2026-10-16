"use client";

import { ROLE_LABEL, USER_CHANGE_KIND_LABEL } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { RoleBadge } from "./role-badge";
import { useEmployeeChanges, type EmployeeChange } from "./queries";

/** What a row says: the role or the line before and after, or that the person was archived (D-060). */
function ChangeLine({ change }: { change: EmployeeChange }) {
  const label = <span className="font-medium">{USER_CHANGE_KIND_LABEL[change.kind]}</span>;
  if (change.kind === "ROLE" && change.fromRole && change.toRole) {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        {label}
        <span className="sr-only">{ROLE_LABEL[change.fromRole]} to</span>
        <RoleBadge role={change.fromRole} />
        <span aria-hidden>→</span>
        <RoleBadge role={change.toRole} />
      </span>
    );
  }
  if (change.kind === "REPORTING_LINE") {
    return (
      <span>
        {label} {change.fromReportsTo?.name ?? "No one"} → {change.toReportsTo?.name ?? "No one"}
      </span>
    );
  }
  return label;
}

/** Who changed this person's role, reporting line or archive, newest first, server-paginated (T-450). */
export function EmployeeHistory({ employeeId }: { employeeId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useEmployeeChanges(employeeId, page);
  return (
    <section aria-labelledby="employee-history" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="employee-history" className="text-overline text-muted-foreground uppercase">
        History
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No changes recorded. A change of role or reporting line will show here.
        </p>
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
