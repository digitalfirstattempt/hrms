"use client";

import { PIPELINE_CHECK_LABEL, STAGE_LABEL, stageName } from "@fa/shared";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CustomStagesSection } from "./custom-stages-section";
import { PipelineStageDialog } from "./pipeline-stage-dialog";
import { usePipelineConfig, type PipelineStageRule } from "@/lib/pipeline-config";

/**
 * Owner-only "Pipeline stages" (T-836, F-103): each stage's own name, whether candidates can be moved into it, where
 * they may come from and what must be filled in first. The stage list itself is fixed (D-662); the Owner's own columns inside a stage are `CustomStagesSection` (T-2456a, D-22456).
 */
export function PipelineSection() {
  const { data, error, isPending, refetch } = usePipelineConfig();
  const [editing, setEditing] = useState<PipelineStageRule | null>(null);

  return (
    <section aria-labelledby="pipeline-stages-heading" className="grid gap-4">
      <div>
        <h2 id="pipeline-stages-heading" className="text-xl font-semibold tracking-tight">
          Pipeline stages
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Name each stage the way your agency says it, switch off a stage you do not use and decide what must be filled in before a candidate enters it. The rules apply when a person moves a candidate; the system still moves candidates when an interview is scheduled or completed.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((rule) => (
              <li key={rule.stage} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {stageName(data.items, rule.stage)}
                    {rule.label && <span className="text-xs font-normal text-muted-foreground">({STAGE_LABEL[rule.stage]})</span>}
                    {!rule.enabled && <StatusBadge tone="warning">Off</StatusBadge>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {rule.allowedFrom.length > 0 ? `From ${rule.allowedFrom.map((s) => stageName(data.items, s)).join(", ")}` : "From any stage"}
                    {rule.requiredChecks.length > 0 && ` · Needs ${rule.requiredChecks.map((c) => PIPELINE_CHECK_LABEL[c].toLowerCase()).join(", ")}`}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setEditing(rule)} aria-label={`Edit ${stageName(data.items, rule.stage)}`}>
                  <Pencil /> Edit
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <CustomStagesSection />
      <PipelineStageDialog rule={editing} rules={data?.items ?? []} onOpenChange={(open) => !open && setEditing(null)} />
    </section>
  );
}
