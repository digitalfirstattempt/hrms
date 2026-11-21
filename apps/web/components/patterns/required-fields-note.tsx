import { CLIENT_SUBMISSION_FIELDS, CLIENT_SUBMISSION_FIELD_LABEL } from "@fa/shared";

/** The labels of the stored field keys, in allow-list order. Keys outside the list are ignored (T-2322). */
export function submissionFieldLabels(fields: readonly string[]): string[] {
  return CLIENT_SUBMISSION_FIELDS.filter((f) => fields.includes(f)).map((f) => CLIENT_SUBMISSION_FIELD_LABEL[f]);
}

/**
 * "This client requires: current CTC, resume" (T-2322): what a client wants on the candidate before they are put forward.
 * Read-only; shows nothing when the client requires nothing extra. `lead` is the sentence start.
 */
export function RequiredFieldsNote({ fields, lead = "This client requires" }: { fields: readonly string[]; lead?: string }) {
  const labels = submissionFieldLabels(fields);
  if (labels.length === 0) return null;
  return (
    <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
      <span className="font-medium text-foreground">{lead}:</span> {labels.join(", ")}.
    </p>
  );
}
