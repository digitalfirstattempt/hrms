"use client";

import { STAGE_LABEL, STAGES, type Stage } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useMoveSubmission, type Submission } from "./queries";

/** Longest note the API takes (`MoveSubmissionDto`). */
const MAX_NOTE = 500;

/** What to move and where to: from a card's menu, a drop on a column, or the detail sheet. */
export type MoveRequest = { submission: Submission; to: Stage };

/** Confirms a stage move with an optional note. The API writes the move to the stage log. */
export function MoveDialog({ request, onOpenChange }: { request: MoveRequest | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {request && (
          <MoveForm key={`${request.submission.id}-${request.to}`} request={request} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ request, onDone }: { request: MoveRequest; onDone: () => void }) {
  const { submission } = request;
  const move = useMoveSubmission();
  const [to, setTo] = useState<Stage>(request.to);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    move.mutate(
      { id: submission.id, body: { stage: to, note: note || null } },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.candidate.name} moved to ${STAGE_LABEL[saved.stage]}.`);
          onDone();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Move {submission.candidate.name}</DialogTitle>
        <DialogDescription>
          {submission.requirement.title} · {submission.requirement.client.name}. Now at {STAGE_LABEL[submission.stage]}.
        </DialogDescription>
      </DialogHeader>
      <Field id="move-stage" label="New stage" required>
        <Select value={to} onValueChange={(v) => setTo(STAGES.find((s) => s === v) ?? to)}>
          <SelectTrigger id="move-stage" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STAGES.filter((s) => s !== submission.stage).map((s) => (
              <SelectItem key={s} value={s}>
                {STAGE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="move-note" label="Note">
        <Textarea id="move-note" name="note" maxLength={MAX_NOTE} rows={3} placeholder="Why it moved, for the stage history" />
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={move.isPending}>
          {move.isPending ? "Moving…" : "Move"}
        </Button>
      </DialogFooter>
    </form>
  );
}
