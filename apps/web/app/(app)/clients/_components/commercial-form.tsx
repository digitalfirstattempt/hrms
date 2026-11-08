"use client";

import { commercialTermsError, FEE_REVISION_NOTE_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { todayInIndia } from "@/lib/datetime";
import { CommercialTermsFields, draftToTerms, useTermsDraft } from "./commercial-terms-fields";
import { useRequestRevision, useSetCommercial, type ClientCommercial } from "./commercial-queries";

/**
 * Change a client's fee model and its numbers, inline in the client sheet (T-893, D-267). `edit` saves
 * them at once (the Owner); `revise` asks for them from a day, to be approved (T-895, D-336).
 */
export function CommercialForm({ clientId, terms, mode, onDone }: { clientId: string; terms: ClientCommercial; mode: "edit" | "revise"; onDone: () => void }) {
  const edit = useSetCommercial(clientId);
  const revise = useRequestRevision(clientId);
  const save = mode === "edit" ? edit : revise;
  const [effectiveFrom, setEffectiveFrom] = useState(todayInIndia());
  const [reason, setReason] = useState("");
  const draft = useTermsDraft(terms);
  const [problem, setProblem] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = draftToTerms(draft);
    const message = typeof next === "string" ? next : commercialTermsError(next);
    setProblem(message);
    if (typeof next === "string" || message) return;
    const done = (text: string) => ({
      onSuccess: () => {
        toast.success(text);
        onDone();
      },
    });
    if (mode === "edit") edit.mutate(next, done("Commercial terms saved."));
    else revise.mutate({ ...next, effectiveFrom, reason: reason.trim() }, done("Revision sent for approval."));
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} aria-label={mode === "edit" ? "Edit commercial terms" : "Revise commercial terms"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <CommercialTermsFields draft={draft} idPrefix="commercial" />
      {mode === "revise" && (
        <>
          <Field id="revision-from" name="effectiveFrom" label="Effective from" required hint="Months before this day keep the rate they were priced at.">
            <Input id="revision-from" type="date" required min={todayInIndia()} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field id="revision-reason" name="reason" label="Why the rate changes" required>
            <Input id="revision-reason" required maxLength={FEE_REVISION_NOTE_MAX} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Annual rate review" />
          </Field>
        </>
      )}
      {problem && <ErrorNote>{problem}</ErrorNote>}
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : mode === "edit" ? "Save terms" : "Send for approval"}
        </Button>
      </div>
    </Form>
  );
}
