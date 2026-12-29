"use client";

import { CheckCircle2, Siren } from "lucide-react";
import { useState } from "react";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { EscalationForm } from "./escalation-form";
import { useClientEscalations, type ClientEscalation } from "./queries";

/**
 * A client's escalations, open ones first, server-paginated. The Owner and Managers see this
 * section (the API refuses everyone else); raise and resolve need `canWrite`, so an archived client
 * only reads (D-115).
 */
export function ClientEscalations({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const canRaise = useCan("client_escalations", "create") && canWrite;
  const canResolve = useCan("client_escalations", "edit") && canWrite;
  const [page, setPage] = useState(1);
  // `"new"` = the raise form; an escalation = its resolve form, shown in place of its row.
  const [editing, setEditing] = useState<ClientEscalation | "new" | null>(null);
  const { data, isPending, error } = useClientEscalations(clientId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="client-escalations" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-escalations" className="text-overline text-muted-foreground uppercase">
          Escalations
        </h3>
        {canRaise && editing !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Siren /> Raise escalation
          </Button>
        )}
      </div>
      {editing === "new" && <EscalationForm clientId={clientId} escalation={null} onDone={() => setEditing(null)} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canRaise ? "No escalations. Raise one when an issue at this client needs immediate attention." : "No escalations."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((escalation) =>
              editing !== "new" && editing?.id === escalation.id ? (
                <li key={escalation.id}>
                  <EscalationForm clientId={clientId} escalation={escalation} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={escalation.id} className="grid gap-1 rounded-xl border bg-card p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <StatusBadge tone={escalation.status === "OPEN" ? "danger" : "success"}>{escalation.status === "OPEN" ? "Open" : "Resolved"}</StatusBadge>
                    {canResolve && escalation.status === "OPEN" && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(escalation)}>
                        <CheckCircle2 /> Resolve
                      </Button>
                    )}
                  </div>
                  <p className="break-words whitespace-pre-line">{escalation.note}</p>
                  <p className="text-xs text-muted-foreground">
                    Raised by {escalation.raisedBy.name} · {formatDateTimeWithYear(escalation.createdAt)}
                  </p>
                  {escalation.status === "RESOLVED" && escalation.resolvedBy && escalation.resolvedAt && (
                    <div className="mt-1 grid gap-1 border-t pt-2">
                      <p className="break-words whitespace-pre-line">{escalation.resolutionNote}</p>
                      <p className="text-xs text-muted-foreground">
                        Resolved by {escalation.resolvedBy.name} · {formatDateTimeWithYear(escalation.resolvedAt)}
                      </p>
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
