"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { moveTargetText } from "../../_components/submission-format";
import { useChangeStageRequest, type StageRequest, type StageRequestAction } from "./queries";
import { useStageName } from "@/lib/pipeline-config";

/** Longest note the API takes. */
const MAX_NOTE = 500;

export type Decision = { request: StageRequest; action: StageRequestAction };

const COPY: Record<StageRequestAction, { title: string; button: string; pending: string; done: string; hint: string }> = {
  approve: { title: "Approve", button: "Approve and move", pending: "Approving…", done: "approved", hint: "Optional. The person who asked sees it." },
  reject: { title: "Reject", button: "Reject", pending: "Rejecting…", done: "rejected", hint: "Needed. The person who asked sees why." },
  cancel: { title: "Cancel", button: "Cancel request", pending: "Cancelling…", done: "cancelled", hint: "Optional." },
};

/** Confirms approving, rejecting or cancelling one request. Rejecting needs a reason; approving moves the stage. */
export function DecisionDialog({ decision, onOpenChange }: { decision: Decision | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={decision !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {decision && <DecisionForm key={`${decision.request.id}-${decision.action}`} decision={decision} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function DecisionForm({ decision, onDone }: { decision: Decision; onDone: () => void }) {
  const stageLabel = useStageName();
  const { request, action } = decision;
  const change = useChangeStageRequest();
  const [noteError, setNoteError] = useState<string | null>(null);
  const copy = COPY[action];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    if (action === "reject" && !note) {
      setNoteError("Give a reason for rejecting.");
      return;
    }
    setNoteError(null);
    change.mutate(
      { id: request.id, action, note },
      {
        onSuccess: (saved) => {
          toast.success(`Request for ${saved.submission.candidate.name} ${copy.done}.`);
          onDone();
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          {copy.title} {request.submission.candidate.name}
        </DialogTitle>
        <DialogDescription>
          {stageLabel(request.fromStage)} → {moveTargetText(request, stageLabel)} · asked by {request.requestedBy.name}
          {request.note ? `: “${request.note}”` : "."}
          {request.droppedOn && ` Drop day: ${formatBusinessDate(request.droppedOn)}.`}
        </DialogDescription>
      </DialogHeader>
      <Field id="decision-note" label={action === "reject" ? "Reason" : "Note"} required={action === "reject"} hint={copy.hint} error={noteError ?? undefined}>
        <Textarea id="decision-note" name="note" maxLength={MAX_NOTE} rows={3} />
      </Field>
      {change.isError && <ErrorNote>{errorMessage(change.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" variant={action === "approve" ? "default" : "outline"} disabled={change.isPending}>
          {change.isPending ? copy.pending : copy.button}
        </Button>
      </DialogFooter>
    </form>
  );
}
