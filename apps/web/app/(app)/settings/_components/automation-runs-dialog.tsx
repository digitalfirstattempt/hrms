"use client";

import { AUTOMATION_EVENT_LABEL, AUTOMATION_RUN_STATUS_LABEL, AUTOMATION_RUN_STATUSES, DEFAULT_PAGE_SIZE, type AutomationRunStatus } from "@fa/shared";
import { History } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useAutomationRuns } from "./automation-queries";

const TONE: Record<AutomationRunStatus, Tone> = { SUCCEEDED: "success", PARTIAL: "warning", FAILED: "danger", BLOCKED: "neutral" };

/** The run log of every rule (T-871, D-319): each time a rule's conditions held, what each action did. */
export function AutomationRunsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">{open && <Log />}</DialogContent>
    </Dialog>
  );
}

function Log() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<AutomationRunStatus | "">("");
  const { data, error, isPending, refetch } = useAutomationRuns(page, DEFAULT_PAGE_SIZE, status);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Run log</DialogTitle>
        <DialogDescription>One line each time a rule ran, newest first. An id is the candidate or submission the event was about.</DialogDescription>
      </DialogHeader>
      <label className="flex items-center gap-2 text-sm">
        Show
        <select
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as AutomationRunStatus | "");
            setPage(1);
          }}
        >
          <option value="">All</option>
          {AUTOMATION_RUN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {AUTOMATION_RUN_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={History} title="No runs" hint="Runs appear here when an event matches a rule." compact />
      ) : (
        <div className="max-h-[50vh] overflow-y-auto rounded-xl border">
          <ul className="divide-y">
            {data.items.map((run) => (
              <li key={run.id} className="px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={TONE[run.status]}>{AUTOMATION_RUN_STATUS_LABEL[run.status]}</StatusBadge>
                  <span className="font-medium">{run.ruleName}</span>
                </p>
                <p className="tabular mt-1 text-xs text-muted-foreground">
                  {formatDateTimeWithYear(run.createdAt)} · {AUTOMATION_EVENT_LABEL[run.event]} · <span className="font-mono">{run.subjectId.slice(0, 8)}</span>
                </p>
                <ul className="mt-1 grid gap-0.5 text-xs">
                  {run.results.map((r, i) => (
                    <li key={i} className={r.ok ? "text-muted-foreground" : "text-danger"}>
                      {r.message}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}
