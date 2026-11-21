"use client";

import { CLIENT_SUBMISSION_FIELDS, CLIENT_SUBMISSION_FIELD_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { submissionFieldLabels } from "@/components/patterns/required-fields-note";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import type { Client } from "./queries";
import { useSetClientSubmissionFields } from "./submission-fields-queries";

/**
 * "Required when submitting" (T-2322, FLOW-029): the extra candidate fields this client needs before a candidate is put forward,
 * picked from the fixed allow-list. `canSet` (the Owner and Managers, `canSetSubmissionFields`) shows checkboxes and Save; others
 * read the list, and nothing shows for them when it is empty. The API checks the role and the client's scope.
 */
export function ClientSubmissionFields({ client, canSet }: { client: Client; canSet: boolean }) {
  if (!canSet) {
    const labels = submissionFieldLabels(client.requiredSubmissionFields);
    if (labels.length === 0) return null;
    return (
      <Section>
        <p className="text-sm">{labels.join(", ")}</p>
      </Section>
    );
  }
  // Keyed on the saved list so a save (or another editor's change) reseeds the ticks.
  return <Editor key={client.requiredSubmissionFields.join(",")} client={client} />;
}

function Section({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="client-submission-fields-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="client-submission-fields-heading" className="text-overline text-muted-foreground uppercase">
        Required when submitting
      </h3>
      {children}
    </section>
  );
}

function Editor({ client }: { client: Client }) {
  const save = useSetClientSubmissionFields(client.id);
  const [ticked, setTicked] = useState<string[]>(client.requiredSubmissionFields);
  const dirty = CLIENT_SUBMISSION_FIELDS.some((f) => ticked.includes(f) !== client.requiredSubmissionFields.includes(f));

  const toggle = (field: string, on: boolean) => setTicked((now) => (on ? [...now, field] : now.filter((f) => f !== field)));
  const onSave = () =>
    save.mutate({ fields: CLIENT_SUBMISSION_FIELDS.filter((f) => ticked.includes(f)) }, { onSuccess: () => toast.success("Required fields saved.") });

  return (
    <Section>
      <p className="text-xs text-muted-foreground">A candidate must have these filled before they can be put forward for this client.</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {CLIENT_SUBMISSION_FIELDS.map((field) => (
          <li key={field}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={ticked.includes(field)} onChange={(event) => toggle(field, event.target.checked)} />
              <span className="first-letter:uppercase">{CLIENT_SUBMISSION_FIELD_LABEL[field]}</span>
            </label>
          </li>
        ))}
      </ul>
      {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
      <div>
        <Button type="button" size="sm" disabled={!dirty || save.isPending} onClick={onSave}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </Section>
  );
}
