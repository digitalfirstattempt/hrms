"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useRequirementChanges, type RequirementChange } from "./queries";
import { replacementDaysText } from "./requirement-replacement-days";
import { RequirementPriorityBadge } from "./requirement-priority-badge";
import { RequirementStatusBadge } from "./requirement-status-badge";

/** A fee as the sheet shows it: null is the client's fee (D-012). */
function feeText(paise: number | null) {
  return paise === null ? "Client's fee" : formatPaise(paise);
}

/** What a row says: only the fields that moved, each old → new (D-067). */
function ChangeLines({ change }: { change: RequirementChange }) {
  return (
    <>
      {change.fromStatus !== change.toStatus && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">Status</span>
          <RequirementStatusBadge status={change.fromStatus} />
          {/* The badge already says the old status: screen readers hear "On hold to Active", not the old status twice (T-2347a). */}
          <span aria-hidden>→</span>
          <span className="sr-only"> to </span>
          <RequirementStatusBadge status={change.toStatus} />
        </span>
      )}
      {change.fromOpenings !== change.toOpenings && (
        <span>
          <span className="font-medium">Openings</span>{" "}
          <span className="tabular">
            {change.fromOpenings} → {change.toOpenings}
          </span>
        </span>
      )}
      {change.fromPriority !== change.toPriority && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">Priority</span>
          <RequirementPriorityBadge priority={change.fromPriority} />
          <span aria-hidden>→</span>
          <span className="sr-only"> to </span>
          <RequirementPriorityBadge priority={change.toPriority} />
        </span>
      )}
      {change.fromReplacementDays !== change.toReplacementDays && (
        <span>
          <span className="font-medium">Replacement days</span>{" "}
          <span className="tabular">
            {replacementDaysText(change.fromReplacementDays)} → {replacementDaysText(change.toReplacementDays)}
          </span>
        </span>
      )}
      {change.fromJdFileName !== change.toJdFileName && (
        <span className="break-words">
          <span className="font-medium">JD file</span> {change.fromJdFileName ?? "None"} → {change.toJdFileName ?? "Removed"}
        </span>
      )}
      {change.customFieldIds.length > 0 && (
        <span>
          <span className="font-medium">Custom fields</span> changed (
          {change.customFieldIds.length})
        </span>
      )}
      {change.fromFeePaise !== change.toFeePaise && (
        <span>
          <span className="font-medium">Fee</span>{" "}
          <span className="tabular">
            {feeText(change.fromFeePaise)} → {feeText(change.toFeePaise)}
          </span>
        </span>
      )}
    </>
  );
}

/** Who changed this requirement's status, openings, priority, fee, replacement days or JD file, newest first, server-paginated. */
export function RequirementChanges({ requirementId }: { requirementId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useRequirementChanges(requirementId, page);
  return (
    <section aria-labelledby="requirement-history" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="requirement-history" className="text-overline text-muted-foreground uppercase">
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
          No changes recorded. A change of status, openings, priority, fee, replacement days or JD file will show here.
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                <ChangeLines change={change} />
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
