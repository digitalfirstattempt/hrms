"use client";

import { RATE_ESCALATION_ACTION_LABEL, type RateEscalationDueState } from "@fa/shared";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { TermLines } from "./term-lines";
import { RateEscalationActions } from "./rate-escalation-actions";
import { RateEscalationForm } from "./rate-escalation-form";
import { escalationSummary } from "./rate-escalation-text";
import { useClientRateEscalations, useEscalationChanges, type RateEscalation } from "./renewal-queries";

const DUE_TONE: Record<RateEscalationDueState, Tone> = { SCHEDULED: "neutral", DUE: "warning", OVERDUE: "danger" };
const DUE_LABEL: Record<RateEscalationDueState, string> = { SCHEDULED: "Scheduled", DUE: "Ready to propose", OVERDUE: "Overdue" };

/**
 * A client's rate escalation schedule (T-908, F-175, D-363 to D-365), in the client sheet: what is
 * planned, when a revision can be proposed, and Propose, Skip and End for `canWrite`. A proposal
 * lands in the fee revisions above for approval; nothing here changes a rate.
 */
export function ClientRateEscalations({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const canPlan = useCan("client_rate_escalations", "create") && canWrite;
  const canAct = useCan("client_rate_escalations", "edit") && canWrite;
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { data, isPending, error } = useClientRateEscalations(clientId, page);
  const hasActive = data?.items.some((e) => e.status === "ACTIVE") ?? false;

  return (
    <section aria-labelledby="client-rate-escalations" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-rate-escalations" className="text-overline text-muted-foreground uppercase">
          Rate escalation
        </h3>
        {canPlan && !creating && data && !hasActive && (
          <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
            <Plus /> Schedule
          </Button>
        )}
      </div>
      {creating && <RateEscalationForm clientId={clientId} onDone={() => setCreating(false)} />}
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canPlan ? "No rate escalation planned. Schedule one to have each rise proposed ahead of its day." : "No rate escalation planned."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((e) => (
              <EscalationRow key={e.id} clientId={clientId} escalation={e} canWrite={canAct} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function EscalationRow({ clientId, escalation, canWrite }: { clientId: string; escalation: RateEscalation; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const changes = useEscalationChanges(clientId, escalation.id, page, open);
  const active = escalation.status === "ACTIVE";

  return (
    <li className="grid gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 font-medium break-words">{escalationSummary(escalation)}</p>
        {escalation.dueState ? <StatusBadge tone={DUE_TONE[escalation.dueState]}>{DUE_LABEL[escalation.dueState]}</StatusBadge> : <StatusBadge>Ended</StatusBadge>}
      </div>
      {escalation.terms && <TermLines terms={escalation.terms} />}
      <p className="text-xs break-words text-muted-foreground">
        {escalation.reason} · by {escalation.createdBy.name}
        {active && ` · can be proposed from ${formatBusinessDate(escalation.proposeFrom)}`}
      </p>
      {escalation.lastProposal && (
        <p className="text-xs text-muted-foreground">
          Last proposed for {formatBusinessDate(escalation.lastProposal.effectiveFrom)} on {formatDateTimeWithYear(escalation.lastProposal.proposedAt)}. See the fee revisions above.
        </p>
      )}
      {canWrite && active && <RateEscalationActions clientId={clientId} escalation={escalation} />}
      <button type="button" className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        History
      </button>
      {open &&
        (changes.error ? (
          <LoadError error={changes.error} compact />
        ) : !changes.data ? (
          <Skeleton className="h-10" />
        ) : (
          <>
            <ul className="grid gap-1 text-xs">
              {changes.data.items.map((c) => (
                <li key={c.id} className="break-words">
                  {RATE_ESCALATION_ACTION_LABEL[c.action]}
                  {c.occurrenceOn && ` for ${formatBusinessDate(c.occurrenceOn)}`} · {c.changedBy.name} · {formatDateTimeWithYear(c.createdAt)}
                  {c.note && <span className="text-muted-foreground"> · {c.note}</span>}
                </li>
              ))}
            </ul>
            {changes.data.total > changes.data.pageSize && <Pager page={changes.data.page} pageSize={changes.data.pageSize} total={changes.data.total} onPage={setPage} />}
          </>
        ))}
    </li>
  );
}
