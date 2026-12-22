"use client";

import { stageName, type Stage, type SubmissionOrigin, type SubmissionStatus } from "@fa/shared";
import { useState } from "react";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { usePipelineConfig } from "@/lib/pipeline-config";
import { countText } from "@/lib/count-text";
import { cn } from "@/lib/utils";
import { columnFilter, type BoardSlot } from "./board-columns";
import { useStageColumn, type Submission } from "./queries";
import { DRAG_TYPE, SubmissionCard } from "./submission-card";

/**
 * One column of the board: a stage's base column or one of its custom stages (T-2456a), its count and its submissions,
 * a server page at a time ("Show more"). A card dropped here asks to move to this column.
 */
export function StageColumn({
  column,
  columns,
  q,
  candidateId,
  status,
  origin,
  onOpen,
  onMove,
  onDragStart,
  onDropHere,
}: {
  column: BoardSlot;
  /** Every board column, for the cards' Move menu. */
  columns: readonly BoardSlot[];
  q: string | undefined;
  candidateId: string | undefined;
  /** Only this status within the stage (T-1904). */
  status?: SubmissionStatus;
  /** Only vendor-sent or only staff submissions (T-2339). */
  origin?: SubmissionOrigin;
  onOpen: (submission: Submission) => void;
  onMove: (submission: Submission, to: Stage, customStageId?: string | null) => void;
  onDragStart: (submission: Submission) => void;
  onDropHere: () => void;
}) {
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage, refetch } = useStageColumn(column.stage, columnFilter(column), q, candidateId, status, origin);
  const { stage, customStageId } = column;
  const config = usePipelineConfig().data?.items;
  const off = config?.find((r) => r.stage === stage)?.enabled === false;
  const [dropping, setDropping] = useState(false);
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages[0]?.total;
  const headingId = `stage-${stage}-${customStageId ?? "base"}`;

  // A switched-off stage's base column stays only while candidates sit in it (T-2456c).
  if (column.off && total === 0 && !error) return null;

  return (
    <section
      aria-labelledby={headingId}
      onDragOver={(event) => {
        if (off || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        setDropping(false);
        if (off || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        onDropHere();
      }}
      className={cn(
        "flex w-72 shrink-0 snap-start flex-col gap-2 rounded-xl border bg-muted/40 p-2",
        dropping && "border-primary bg-primary-soft",
      )}
    >
      <div className="flex items-center gap-2 px-1 pt-1">
        <span className={cn("size-2 rounded-full", STAGE_DOT[stage])} aria-hidden />
        <h2 id={headingId} className="text-sm font-semibold">
          {customStageId ? column.label : stageName(config, stage)}
        </h2>
        {customStageId && <span className="truncate text-xs text-muted-foreground">in {stageName(config, stage)}</span>}
        {off && <span className="text-xs text-muted-foreground">(off)</span>}
        {total !== undefined && (
          <span className="tabular ml-auto text-xs text-muted-foreground">{countText(total, "application")}</span>
        )}
      </div>
      {items.length > 0 ? (
        <ul className="grid gap-2">
          {items.map((s) => (
            <SubmissionCard
              key={s.id}
              submission={s}
              columns={columns}
              onOpen={() => onOpen(s)}
              onMove={(to, customStageId) => onMove(s, to, customStageId)}
              onDragStart={() => onDragStart(s)}
            />
          ))}
        </ul>
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        !error && <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">No applications here</p>
      )}
      {/* A failed "Show more" keeps the cards already loaded; the note sits below them and "Show more" retries. */}
      {error && (
        <div className="grid gap-1">
          <ErrorNote size="xs">{errorMessage(error)}</ErrorNote>
          {items.length === 0 && (
            <Button variant="ghost" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          )}
        </div>
      )}
      {hasNextPage && (
        <Button variant="ghost" size="sm" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          {isFetchingNextPage ? "Loading…" : "Show more"}
        </Button>
      )}
    </section>
  );
}
