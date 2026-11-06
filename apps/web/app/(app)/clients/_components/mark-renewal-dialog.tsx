"use client";

import { AGREEMENT_RENEWAL_STATUS_LABEL, RENEWAL_NOTE_MAX } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useMarkRenewal } from "./renewal-queries";

export interface MarkTarget {
  id: string;
  title: string;
  status: "NOT_RENEWING" | "LAPSED";
}

/** Records that an agreement will not renew, or that it lapsed after its expiry day, with the reason (T-908, D-364). */
export function MarkRenewalDialog({ clientId, target, onClose }: { clientId: string; target: MarkTarget | null; onClose: () => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{target && <MarkForm key={`${target.id}-${target.status}`} clientId={clientId} target={target} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function MarkForm({ clientId, target, onClose }: { clientId: string; target: MarkTarget; onClose: () => void }) {
  const mark = useMarkRenewal(clientId);
  const label = AGREEMENT_RENEWAL_STATUS_LABEL[target.status].toLowerCase();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    mark.mutate(
      { id: target.id, status: target.status, note },
      {
        onSuccess: () => {
          toast.success(`${target.title} marked ${label}.`);
          onClose();
        },
      },
    );
  };

  return (
    <Form error={mark.error} onSubmit={onSubmit} aria-label={`Mark ${target.title} ${label}`} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <DialogHeader>
        <DialogTitle>Mark {target.title} as {label}</DialogTitle>
        <DialogDescription>It leaves the renewal list. You can still renew it later by uploading the new agreement.</DialogDescription>
      </DialogHeader>
      <Field id="mark-note" name="note" label="Reason" required>
        <Textarea id="mark-note" name="note" required maxLength={RENEWAL_NOTE_MAX} rows={3} autoFocus />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={mark.isPending}>
          {mark.isPending ? "Saving…" : `Mark ${label}`}
        </Button>
      </DialogFooter>
    </Form>
  );
}
