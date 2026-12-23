"use client";

import { SUBMISSION_STATUS_LABEL, statusesForStage, type Stage } from "@fa/shared";
import { MoveRight } from "lucide-react";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { candidateCode, requirementCode } from "@/lib/codes";
import { ageInDays, formatAge } from "@/lib/datetime";
import { moveTargetText } from "../../_components/submission-format";
import { inColumn, placeName, type BoardSlot } from "./board-columns";
import type { Submission } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** `dataTransfer` type carrying a dragged card's submission id. */
export const DRAG_TYPE = "application/x-fa-submission";

/**
 * One candidate on the board. Click to open the detail; "Move" (or drag to another column on
 * desktop) picks the next stage or column. The menu is the keyboard and touch path; it lists the board's columns
 * (custom stages included, T-2456a) and the move dialog applies the agency's rules. A row the caller may only read
 * (`canMove` false, T-2513) has no Move and does not drag.
 */
export function SubmissionCard({
  submission,
  columns,
  onOpen,
  onMove,
  onDragStart,
}: {
  submission: Submission;
  columns: readonly BoardSlot[];
  onOpen: () => void;
  onMove: (to: Stage, customStageId?: string | null) => void;
  onDragStart: () => void;
}) {
  const stageLabel = useStageName();
  const { candidate, requirement } = submission;
  return (
    <li
      draggable={submission.canMove}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, submission.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      className="grid gap-2 rounded-lg border bg-card p-3 transition-shadow hover:shadow-card-hover"
    >
      <button
        type="button"
        onClick={onOpen}
        className="grid min-w-0 gap-0.5 rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="truncate font-medium hover:underline">{candidate.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{candidateCode(candidate.code)}</span>
        <span className="mt-1 truncate text-xs">{requirement.title}</span>
        <span className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{requirementCode(requirement.code)}</span> · {requirement.client.name}
        </span>
      </button>
      {(submission.status || submission.customStage) && (
        <div className="flex flex-wrap gap-1">
          {submission.customStage && <StatusBadge>{submission.customStage.label}</StatusBadge>}
          {submission.status && <StatusBadge tone="info">{SUBMISSION_STATUS_LABEL[submission.status]}</StatusBadge>}
        </div>
      )}
      {submission.pendingRequest && (
        <StatusBadge tone="warning">Pending approval · {moveTargetText(submission.pendingRequest, stageLabel)}</StatusBadge>
      )}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {submission.owner.name} · <span className="tabular">{formatAge(ageInDays(submission.stageSince))}</span>
        </span>
        {submission.canMove && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={`Move ${candidate.name} to another stage`}>
                Move <MoveRight />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {statusesForStage(submission.stage).length > 0 && (
                <DropdownMenuItem onSelect={() => onMove(submission.stage)}>Change status</DropdownMenuItem>
              )}
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {columns
                .filter((c) => !c.off && !inColumn(submission, c.stage, c.customStageId))
                .map((c) => (
                  <DropdownMenuItem key={`${c.stage}-${c.customStageId ?? ""}`} onSelect={() => onMove(c.stage, c.customStageId)}>
                    {c.customStageId ? placeName(stageLabel(c.stage), c) : stageLabel(c.stage)}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}
