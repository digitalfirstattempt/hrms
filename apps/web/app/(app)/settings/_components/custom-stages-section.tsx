"use client";

import { CUSTOM_STAGES_MAX, STAGES, canManagePipelineConfig, type Stage } from "@fa/shared";
import { Archive, ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCustomStages, useStageName, type CustomStage } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CustomStageDialog } from "./custom-stage-dialog";
import { movedIds } from "./custom-field-order";
import { useArchiveCustomStage, useReorderCustomStages } from "./pipeline-config-queries";

/** One kind's live custom stages in board order. */
function ofKind(items: readonly CustomStage[], kind: Stage): CustomStage[] {
  return items.filter((c) => c.kind === kind).sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
}

/**
 * Owner-only "Custom stages" (T-2456a, D-22456): the agency's own board columns inside the fixed stages, grouped by stage.
 * Add, rename, move up or down within the stage, archive (refused by the API while a candidate is in it). Hidden from
 * other roles; the API refuses their writes.
 */
export function CustomStagesSection() {
  const me = useCurrentUser();
  if (!canManagePipelineConfig(me.role)) return null;
  return <CustomStagesBody />;
}

function CustomStagesBody() {
  const stageName = useStageName();
  const { data, error, isPending, refetch } = useCustomStages();
  const [editing, setEditing] = useState<{ stage: CustomStage | null; kind: Stage } | null>(null);
  const [archiving, setArchiving] = useState<CustomStage | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const archive = useArchiveCustomStage();
  const reorder = useReorderCustomStages();
  const items = data?.items ?? [];
  const full = items.length >= CUSTOM_STAGES_MAX;

  const onArchive = () => {
    if (!archiving) return;
    const stage = archiving;
    archive.mutate(stage.id, {
      onSuccess: () => {
        toast.success(`${stage.label} archived.`);
        setArchiveError(null);
        setArchiving(null);
      },
      onError: (err) => {
        // The 409 `CUSTOM_STAGE_IN_USE` sentence says how many candidates are still in it.
        setArchiveError(errorMessage(err));
        setArchiving(null);
      },
    });
  };

  const onMove = (kind: Stage, list: CustomStage[], index: number, delta: -1 | 1) =>
    reorder.mutate({ kind, ids: movedIds(list.map((c) => c.id), index, delta) }, { onError: (err) => toast.error(errorMessage(err)) });

  return (
    <section aria-labelledby="custom-stages-heading" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="custom-stages-heading" className="text-lg font-semibold tracking-tight">
            Custom stages
          </h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Your own board columns inside a stage, such as Client round 2 inside Interview scheduled. They show after the stage&apos;s own column. A candidate in one still counts as that stage everywhere else.
          </p>
        </div>
        <Button onClick={() => setEditing({ stage: null, kind: STAGES[0] })} disabled={full || isPending || Boolean(error)}>
          <Plus /> Add custom stage
        </Button>
      </div>
      <p className={cn("tabular text-sm", full ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
        {items.length}/{CUSTOM_STAGES_MAX} custom stages used
        {full && " · Archive one to add another."}
      </p>
      {archiveError && <ErrorNote>{archiveError}</ErrorNote>}
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-12 rounded-xl" />
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No custom stages yet. The board shows the fixed stages only.</p>
      ) : (
        <div className="grid gap-3">
          {STAGES.map((kind) => {
            const list = ofKind(items, kind);
            if (list.length === 0) return null;
            return (
              <div key={kind} className="grid gap-2">
                <h4 className="text-sm font-medium">{stageName(kind)}</h4>
                <ul className="divide-y rounded-xl border bg-card" aria-label={`Custom stages in ${stageName(kind)}`}>
                  {list.map((stage, index) => (
                    <li key={stage.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="min-w-0 font-medium break-words">{stage.label}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="icon-sm" onClick={() => onMove(kind, list, index, -1)} disabled={index === 0 || reorder.isPending} aria-label={`Move ${stage.label} up`}>
                          <ArrowUp />
                        </Button>
                        <Button variant="outline" size="icon-sm" onClick={() => onMove(kind, list, index, 1)} disabled={index === list.length - 1 || reorder.isPending} aria-label={`Move ${stage.label} down`}>
                          <ArrowDown />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setEditing({ stage, kind })} aria-label={`Rename ${stage.label}`}>
                          <Pencil /> Rename
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setArchiving(stage)} aria-label={`Archive ${stage.label}`}>
                          <Archive /> Archive
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      <CustomStageDialog open={editing !== null} stage={editing?.stage ?? null} kind={editing?.kind ?? STAGES[0]} onOpenChange={(open) => !open && setEditing(null)} />
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.label ?? "stage"}?`}
        description="The column leaves the board. A stage with candidates in it cannot be archived; move them out first. The stage history keeps its name."
        confirmLabel="Archive"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
