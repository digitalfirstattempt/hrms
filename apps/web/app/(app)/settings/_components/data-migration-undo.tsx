"use client";

import { DATA_MIGRATION_ENTITY_LABEL, DATA_MIGRATION_UNDO_REASON_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useUndoMigrationRun, type MigrationRun } from "./data-migration-queries";

/** What the undo does to each kind of record, in the words the confirm dialog uses. */
const EFFECT = {
  CLIENT: "Its clients are archived.",
  REQUIREMENT: "Its jobs are archived.",
  CANDIDATE: "Its candidates are archived and erased (name, phone, email and notes), so the same file can be imported again.",
} as const;

/**
 * The Owner's "Undo run…" on an import in the history (T-1031, D-500): a reason, then a confirm. The API refuses with a 409 when a record changed
 * since; that sentence stays in the dialog with the reason. The dialog stays mounted when the run turns out to be undone already (a refusal
 * reloads the history), so the sentence is not lost with the button.
 */
export function UndoRun({ run, standing }: { run: MigrationRun; standing: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const undo = useUndoMigrationRun();
  const { reset } = undo;
  const label = `${DATA_MIGRATION_ENTITY_LABEL[run.entity]}: ${run.fileName || "file"}`;

  const close = () => {
    setOpen(false);
    setReason("");
    reset();
  };

  const onOpenChange = (next: boolean) => {
    if (next) setOpen(true);
    // A close while the request runs would drop its answer, a 409 sentence included.
    else if (!undo.isPending) close();
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (reason.trim() === "") return;
    undo.mutate(
      { id: run.id, reason },
      {
        onSuccess: (done) => {
          close();
          toast.success(`${label} undone: ${done.undoneRows ?? 0} ${done.undoneRows === 1 ? "record" : "records"} archived.`);
        },
      },
    );
  };

  return (
    <>
      {standing && (
        <Button type="button" variant="outline" size="sm" aria-label={`Undo the import ${label}`} onClick={() => setOpen(true)}>
          Undo run…
        </Button>
      )}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <Form onSubmit={onSubmit} error={undo.error} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Undo the import {label}?</DialogTitle>
              <DialogDescription>
                Every record this run added is taken back. {EFFECT[run.entity]} Nothing is deleted, the old ids become free, and importing the same file again adds the rows again. The undo is logged with your reason. If any of
                the records was changed since the import, nothing is undone.
              </DialogDescription>
            </DialogHeader>
            <Field id="undo-run-reason" name="reason" label="Reason" required hint={`Up to ${DATA_MIGRATION_UNDO_REASON_MAX} characters. It is kept with the run.`}>
              <Textarea id="undo-run-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={DATA_MIGRATION_UNDO_REASON_MAX} />
            </Field>
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={undo.isPending} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={reason.trim() === "" || undo.isPending}>
                {undo.isPending ? "Undoing…" : "Undo run"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
}
