"use client";

import { LINEUP_REMARK_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useSetManagerRemark, useSetReferenceRemark } from "@/lib/lineup-remarks";

/** The remark to edit: on the submission, so a Lineups row and a Joinings row open the same one (T-2515). */
export type LineupRemarkTarget = { kind: "reference" | "manager"; submissionId: string; candidateName: string; remark: string | null };

/** Edits the remark by reference (the owner) or by manager (Owner, Manager), on Lineups and Joinings. Empty clears it. */
export function LineupRemarkDialog({ target, onClose }: { target: LineupRemarkTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{target && <RemarkForm key={`${target.kind}-${target.submissionId}`} target={target} onDone={onClose} />}</DialogContent>
    </Dialog>
  );
}

function RemarkForm({ target, onDone }: { target: LineupRemarkTarget; onDone: () => void }) {
  const reference = useSetReferenceRemark();
  const manager = useSetManagerRemark();
  const save = target.kind === "reference" ? reference : manager;
  const current = target.remark ?? "";
  const [text, setText] = useState(current);
  const title = target.kind === "reference" ? "Remark by reference" : "Remark by manager";
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(
      { id: target.submissionId, body: { remark: text.trim() || null } },
      {
        onSuccess: () => {
          toast.success(text.trim() ? "Remark saved." : "Remark cleared.");
          onDone();
        },
      },
    );
  };
  return (
    <Form onSubmit={onSubmit} error={save.error} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>For {target.candidateName}. Leave it empty to clear it.</DialogDescription>
      </DialogHeader>
      <Field id="lineup-remark" name="remark" label="Remark">
        <Textarea id="lineup-remark" value={text} onChange={(e) => setText(e.target.value)} maxLength={LINEUP_REMARK_MAX} rows={3} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || text.trim() === current.trim()}>
          {save.isPending ? "Saving…" : "Save remark"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
