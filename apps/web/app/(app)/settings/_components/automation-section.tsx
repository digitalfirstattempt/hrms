"use client";

import { AUTOMATION_EVENT_LABEL, AUTOMATION_RULES_MAX, DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Archive, FileClock, History, Pause, Pencil, Play, Plus, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { AutomationRuleChangesDialog } from "./automation-rule-changes-dialog";
import { AutomationRuleDialog } from "./automation-rule-dialog";
import { AutomationRunsDialog } from "./automation-runs-dialog";
import { useStageName } from "@/lib/pipeline-config";
import { describeAction, describeCondition } from "./automation-summary";
import { useArchiveAutomationRule, useAutomationRules, useSetAutomationRuleActive, type AutomationRule } from "./automation-queries";

/**
 * Owner-only "Workflow automation" (T-871, F-138, D-318 to D-321): rules that run when an event happens, with the run log.
 * The API checks the rule, runs it after the change is saved and stops loops; this only shows and asks.
 */
export function AutomationSection() {
  const stageLabel = useStageName();
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useAutomationRules(page, DEFAULT_PAGE_SIZE);
  const [editing, setEditing] = useState<{ rule: AutomationRule | null } | null>(null);
  const [archiving, setArchiving] = useState<AutomationRule | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [changesOf, setChangesOf] = useState<AutomationRule | null>(null);
  const archive = useArchiveAutomationRule();
  const setActive = useSetAutomationRuleActive();
  const full = (data?.total ?? 0) >= AUTOMATION_RULES_MAX;

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: () => {
        toast.success(`${archiving.name} archived.`);
        setArchiving(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };
  const onToggle = (rule: AutomationRule) =>
    setActive.mutate({ id: rule.id, active: !rule.active }, { onSuccess: () => toast.success(rule.active ? `${rule.name} paused.` : `${rule.name} resumed.`), onError: (err) => toast.error(errorMessage(err)) });

  return (
    <section aria-labelledby="automation-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="automation-heading" className="text-xl font-semibold tracking-tight">
            Workflow automation
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            When something happens, notify someone, give someone a task or ask someone to approve. Rules run after the change is saved, act as the person who made them, and are stopped if they start themselves again or run more than 30 times a minute.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setLogOpen(true)}>
            <History /> Run log
          </Button>
          <Button onClick={() => setEditing({ rule: null })} disabled={full} title={full ? `At most ${AUTOMATION_RULES_MAX} rules` : undefined}>
            <Plus /> Add rule
          </Button>
        </div>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Workflow} title="No rules" hint="Add a rule to react to a candidate being added or a submission moving stage." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((rule) => (
              <li key={rule.id} className="grid gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {rule.name}
                    <StatusBadge tone={rule.active ? "success" : "neutral"}>{rule.active ? "Active" : "Paused"}</StatusBadge>
                  </p>
                  <p className="mt-1 text-sm">
                    <span className="text-muted-foreground">When </span>
                    {AUTOMATION_EVENT_LABEL[rule.event]}
                    {rule.conditions.map((c) => (
                      <span key={c.field} className="text-muted-foreground">
                        {" "}
                        · {describeCondition(c, stageLabel)}
                      </span>
                    ))}
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
                    {rule.actions.map((a, i) => (
                      <li key={i}>{describeAction(a)}</li>
                    ))}
                  </ul>
                  <p className="tabular mt-1 text-xs text-muted-foreground">{rule.lastRunAt ? `Last ran ${formatDateTimeWithYear(rule.lastRunAt)}` : "Has not run yet"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ rule })} aria-label={`Edit ${rule.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button variant="outline" size="sm" disabled={setActive.isPending} onClick={() => onToggle(rule)} aria-label={`${rule.active ? "Pause" : "Resume"} ${rule.name}`}>
                    {rule.active ? <Pause /> : <Play />} {rule.active ? "Pause" : "Resume"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setChangesOf(rule)} aria-label={`Changes to ${rule.name}`}>
                    <FileClock /> Changes
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArchiving(rule)} aria-label={`Archive ${rule.name}`}>
                    <Archive /> Archive
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
      <AutomationRuleDialog open={editing !== null} rule={editing?.rule ?? null} onOpenChange={(open) => !open && setEditing(null)} />
      <AutomationRunsDialog open={logOpen} onOpenChange={setLogOpen} />
      <AutomationRuleChangesDialog rule={changesOf} onOpenChange={(open) => !open && setChangesOf(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "rule"}?`}
        description="It stops running and cannot be resumed. Its run log stays."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
