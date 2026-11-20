"use client";

import { AUTOMATION_RULE_CHANGE_KIND_LABEL, DEFAULT_PAGE_SIZE } from "@fa/shared";
import { History } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useStageName } from "@/lib/pipeline-config";
import { useAutomationRuleChanges, type AutomationRule } from "./automation-queries";
import { ruleChangeLines, type RuleChangeLine } from "./automation-summary";

/**
 * One rule's "Changes" (T-2212, on T-2154's `automation_rule_changes`, D-22154c): each step, who and when, and every
 * field it changed with the value before and after. The API keeps the rule as it stood; this only words it.
 */
export function AutomationRuleChangesDialog({ rule, onOpenChange }: { rule: AutomationRule | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={rule !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">{rule && <Changes rule={rule} />}</DialogContent>
    </Dialog>
  );
}

function Changes({ rule }: { rule: AutomationRule }) {
  const stageLabel = useStageName();
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useAutomationRuleChanges(rule.id, page, DEFAULT_PAGE_SIZE);
  // A snapshot names people by id; the rule as it is now names the ones it still has.
  const names = new Map(rule.actions.map((a) => [a.userId, a.userName]));
  const personName = (userId: string) => names.get(userId) ?? "a person no longer on this rule";

  return (
    <>
      <DialogHeader>
        <DialogTitle>Changes to {rule.name}</DialogTitle>
        <DialogDescription>Each step of the rule, newest first, with what it was before and what it became.</DialogDescription>
      </DialogHeader>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={History} title="No changes" hint="Steps appear here when the rule is edited, paused, resumed or archived." compact />
      ) : (
        <div className="max-h-[60vh] overflow-y-auto rounded-xl border">
          <ul className="divide-y">
            {data.items.map((change) => {
              const lines = ruleChangeLines(change.before, change.after, personName, stageLabel);
              return (
                <li key={change.id} className="grid gap-2 px-3 py-2 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="neutral">{AUTOMATION_RULE_CHANGE_KIND_LABEL[change.kind]}</StatusBadge>
                    <span className="tabular text-xs text-muted-foreground">
                      {change.changedByName} · {formatDateTimeWithYear(change.createdAt)}
                    </span>
                  </p>
                  {change.after === null ? (
                    <p className="text-xs text-muted-foreground">Recorded before previous values were kept.</p>
                  ) : lines.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Saved with no change.</p>
                  ) : (
                    <dl className="grid gap-2">
                      {lines.map((line) => (
                        <ChangeLine key={line.label} line={line} />
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

function ChangeLine({ line }: { line: RuleChangeLine }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <dt className="text-xs font-medium text-muted-foreground">{line.label}</dt>
      <dd className="grid min-w-0 gap-1 text-xs sm:grid-cols-2 sm:gap-3">
        {line.before !== null && <Value heading="Before" lines={line.before} />}
        <Value heading={line.before === null ? "Set to" : "After"} lines={line.after} />
      </dd>
    </div>
  );
}

function Value({ heading, lines }: { heading: string; lines: string[] }) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/40 px-2 py-1">
      <span className="text-overline uppercase text-muted-foreground">{heading}</span>
      <ul className="grid gap-0.5 break-words">
        {lines.length === 0 ? <li className="text-muted-foreground">None</li> : lines.map((text, i) => <li key={i}>{text}</li>)}
      </ul>
    </div>
  );
}
