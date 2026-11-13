"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useEditStageRemark } from "./queries";

/** Longest remark and reason the API takes (`EditStageRemarkDto`). */
const MAX_TEXT = 500;

export type RemarkTarget = { submissionId: string; changeId: string; note: string | null };

/** Edits one stage-log remark. A reason is required; the API keeps the old text, who changed it, when and why. */
export function EditRemarkDialog({ target, onOpenChange }: { target: RemarkTarget | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>{target && <EditRemarkForm key={target.changeId} target={target} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function EditRemarkForm({ target, onDone }: { target: RemarkTarget; onDone: () => void }) {
  const edit = useEditStageRemark();
  const [note, setNote] = useState(target.note ?? "");
  const [reason, setReason] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    edit.mutate(
      { id: target.submissionId, changeId: target.changeId, body: { note: note.trim() || null, reason } },
      {
        onSuccess: () => {
          toast.success("Remark updated. The earlier text is kept in its history.");
          onDone();
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={edit.error} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Edit remark</DialogTitle>
        <DialogDescription>The earlier text stays in the remark&apos;s history with your name, the time and your reason.</DialogDescription>
      </DialogHeader>
      <Field id="remark-note" name="note" label="Remark">
        <Textarea id="remark-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_TEXT} rows={3} />
      </Field>
      <Field id="remark-reason" name="reason" label="Reason for the change" required>
        <Textarea id="remark-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={MAX_TEXT} rows={2} aria-required />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={edit.isPending}>
          {edit.isPending ? "Saving…" : "Save remark"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
