"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { ClientStatusBadge } from "./client-status-badge";
import { useClientChanges, type ClientChange } from "./queries";

/** What a row says: the first row says who runs the new client, a later one only what moved (D-062, D-113). */
function ChangeLines({ change }: { change: ClientChange }) {
  const startsMoved = change.fromContractStartsOn !== change.toContractStartsOn;
  const endsMoved = change.fromContractEndsOn !== change.toContractEndsOn;
  if (change.fromManager === null || change.fromStatus === null) {
    return (
      <>
        <span className="font-medium">Client added</span>
        <span className="flex flex-wrap items-center gap-1.5">
          Run by {change.toManager.name}
          <ClientStatusBadge status={change.toStatus} />
        </span>
        {(change.toContractStartsOn || change.toContractEndsOn) && (
          <span>
            <span className="font-medium">Contract</span> {formatBusinessDate(change.toContractStartsOn)} to {formatBusinessDate(change.toContractEndsOn)}
          </span>
        )}
      </>
    );
  }
  const managerMoved = change.fromManager.id !== change.toManager.id;
  const statusMoved = change.fromStatus !== change.toStatus;
  return (
    <>
      {managerMoved && (
        <span>
          <span className="font-medium">Manager</span> {change.fromManager.name} → {change.toManager.name}
        </span>
      )}
      {statusMoved && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">Status</span>
          <ClientStatusBadge status={change.fromStatus} />
          {/* The badge already says the old status: screen readers hear "On hold to Active", not the old status twice (T-2347a). */}
          <span aria-hidden>→</span>
          <span className="sr-only"> to </span>
          <ClientStatusBadge status={change.toStatus} />
        </span>
      )}
      {startsMoved && (
        <span>
          <span className="font-medium">Contract starts</span> {formatBusinessDate(change.fromContractStartsOn)} → {formatBusinessDate(change.toContractStartsOn)}
        </span>
      )}
      {endsMoved && (
        <span>
          <span className="font-medium">Contract ends</span> {formatBusinessDate(change.fromContractEndsOn)} → {formatBusinessDate(change.toContractEndsOn)}
        </span>
      )}
    </>
  );
}

/** Who changed this client's manager, status or contract dates, newest first, server-paginated. */
export function ClientHistory({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useClientChanges(clientId, page);
  return (
    <section aria-labelledby="client-history" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="client-history" className="text-overline text-muted-foreground uppercase">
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
          No changes recorded. A change of manager, status or contract date will show here.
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
