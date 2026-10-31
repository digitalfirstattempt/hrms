"use client";

import { CLIENT_ESCALATION_NOTE_MAX } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useRaiseEscalation, useResolveEscalation, type ClientEscalation } from "./queries";

/**
 * Raise an escalation (`escalation` null) or resolve an open one, inline in the client sheet. Both
 * take one required note (D-115).
 */
export function EscalationForm({ clientId, escalation, onDone }: { clientId: string; escalation: ClientEscalation | null; onDone: () => void }) {
  const raise = useRaiseEscalation(clientId);
  const resolve = useResolveEscalation(clientId);
  const save = escalation ? resolve : raise;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "").trim();
    const done = (message: string) => ({
      onSuccess: () => {
        toast.success(message);
        onDone();
      },
    });
    if (escalation) resolve.mutate({ id: escalation.id, note }, done("Escalation resolved."));
    else raise.mutate(note, done("Escalation raised."));
  };

  const label = escalation ? "Resolution note" : "What needs attention";
  return (
    <Form
      error={save.error}
      onSubmit={onSubmit}
      aria-label={escalation ? "Resolve escalation" : "Raise escalation"}
      className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3"
    >
      <Field id="note" label={label} required>
        <Textarea
          id="note"
          name="note"
          required
          autoFocus
          maxLength={CLIENT_ESCALATION_NOTE_MAX}
          rows={3}
          placeholder={escalation ? "Called the client; replacements start on Monday." : "Two joiners did not report and the client wants a call today."}
        />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : escalation ? "Resolve" : "Raise escalation"}
        </Button>
      </div>
    </Form>
  );
}
