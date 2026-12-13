"use client";

import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { mayFillClientForm, missingClientFields } from "@/app/(app)/candidates/pipeline/_components/interested-flow";
import { useSubmission, type Submission } from "@/app/(app)/candidates/pipeline/_components/queries";

/**
 * Scheduling an interview with required client form answers missing prompts to fill them (T-2465), as the pipeline move
 * dialog does; it never blocks the booking. `onFill` opens the Fill client form, which the caller renders outside its
 * form so the dialog's submit does not bubble to the booking. Saving refetches the submission, so the note goes away.
 */
export function ClientFormPrompt({ submissionId, onFill }: { submissionId: string; onFill: (submission: Submission) => void }) {
  const { data: submission } = useSubmission(submissionId);
  if (!submission || !mayFillClientForm(submission)) return null;
  const gaps = missingClientFields(submission.clientFields, submission.clientFieldAnswers);
  if (gaps.length === 0) return null;
  return (
    <ErrorNote tone="warning">
      The client form is missing {gaps.map((f) => f.label).join(", ")}. Every candidate whose interview is booked gets a client form.{" "}
      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => onFill(submission)}>
        Fill client form
      </Button>
    </ErrorNote>
  );
}
