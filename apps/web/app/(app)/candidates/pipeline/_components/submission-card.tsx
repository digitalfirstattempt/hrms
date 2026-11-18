"use client";

import { STAGES, SUBMISSION_STATUS_LABEL, statusesForStage, type Stage } from "@fa/shared";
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
import type { Submission } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** `dataTransfer` type carrying a dragged card's submission id. */
export const DRAG_TYPE = "application/x-fa-submission";

/**
 * One candidate on the board. Click to open the detail; "Move" (or drag to another column on
 * desktop) picks the next stage. The menu is the keyboard and touch path.
 */
export function SubmissionCard({
  submission,
  onOpen,
  onMove,
  onDragStart,
}: {
  submission: Submission;
  onOpen: () => void;
  onMove: (to: Stage) => void;
  onDragStart: () => void;
}) {
  const stageLabel = useStageName();
  const { candidate, requirement } = submission;
  return (
    <li
      draggable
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
      {submission.status && (
        <div className="flex">
          <StatusBadge tone="info">{SUBMISSION_STATUS_LABEL[submission.status]}</StatusBadge>
        </div>
      )}
      {submission.pendingRequest && (
        <StatusBadge tone="warning">Pending approval · {stageLabel(submission.pendingRequest.toStage)}</StatusBadge>
      )}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {submission.owner.name} · <span className="tabular">{formatAge(ageInDays(submission.stageSince))}</span>
        </span>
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
            {STAGES.filter((s) => s !== submission.stage).map((s) => (
              <DropdownMenuItem key={s} onSelect={() => onMove(s)}>
                {stageLabel(s)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
