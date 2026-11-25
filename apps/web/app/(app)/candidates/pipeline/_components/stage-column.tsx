"use client";

import { stageName, type Stage, type SubmissionOrigin, type SubmissionStatus } from "@fa/shared";
import { useState } from "react";
import { STAGE_DOT } from "@/components/patterns/status-badge";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { usePipelineConfig } from "@/lib/pipeline-config";
import { cn } from "@/lib/utils";
import { useStageColumn, type Submission } from "./queries";
import { DRAG_TYPE, SubmissionCard } from "./submission-card";

/**
 * One stage of the board: its count and its submissions, a server page at a time ("Show more").
 * A card dropped here asks to move to this stage.
 */
export function StageColumn({
  stage,
  q,
  candidateId,
  status,
  origin,
  onOpen,
  onMove,
  onDragStart,
  onDropHere,
}: {
  stage: Stage;
  q: string | undefined;
  candidateId: string | undefined;
  /** Only this status within the stage (T-1904). */
  status?: SubmissionStatus;
  /** Only vendor-sent or only staff submissions (T-2339). */
  origin?: SubmissionOrigin;
  onOpen: (submission: Submission) => void;
  onMove: (submission: Submission, to: Stage) => void;
  onDragStart: (submission: Submission) => void;
  onDropHere: () => void;
}) {
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage, refetch } = useStageColumn(stage, q, candidateId, status, origin);
  const config = usePipelineConfig().data?.items;
  const off = config?.find((r) => r.stage === stage)?.enabled === false;
  const [dropping, setDropping] = useState(false);
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages[0]?.total;
  const headingId = `stage-${stage}`;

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
          {stageName(config, stage)}
        </h2>
        {off && <span className="text-xs text-muted-foreground">(off)</span>}
        {total !== undefined && (
          <span className="tabular ml-auto text-xs text-muted-foreground">{total === 1 ? "1 candidate" : `${total} candidates`}</span>
        )}
      </div>
      {items.length > 0 ? (
        <ul className="grid gap-2">
          {items.map((s) => (
            <SubmissionCard key={s.id} submission={s} onOpen={() => onOpen(s)} onMove={(to) => onMove(s, to)} onDragStart={() => onDragStart(s)} />
          ))}
        </ul>
      ) : isPending ? (
        <div className="grid gap-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        !error && <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">No candidates here</p>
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
