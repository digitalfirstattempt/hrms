"use client";

import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { mayFillClientForm, missingClientFields } from "@/app/(app)/candidates/pipeline/_components/interested-flow";
import { useSubmission, type Submission } from "@/app/(app)/candidates/pipeline/_components/queries";

/**
 * Scheduling an interview with required client form answers missing prompts to fill them (T-2465), as the pipeline move
 * dialog does. The API refuses the booking with 409 until they are stored (T-2479, D-22479); `refused` (that 409) turns
 * the note red and keeps it shown even when the loaded answers look complete (the client added a question since).
 * `onFill` opens the Fill client form, which the caller renders outside its form so the dialog's submit does not bubble
 * to the booking. Saving refetches the submission, so the note goes away.
 */
export function ClientFormPrompt({ submissionId, onFill, refused = false }: { submissionId: string; onFill: (submission: Submission) => void; refused?: boolean }) {
  const { data: submission } = useSubmission(submissionId);
  if (!submission || !mayFillClientForm(submission)) return null;
  const gaps = missingClientFields(submission.clientFields, submission.clientFieldAnswers);
  if (gaps.length === 0 && !refused) return null;
  return (
    <ErrorNote tone={refused ? "danger" : "warning"}>
      {gaps.length > 0 ? `The client form is missing ${gaps.map((f) => f.label).join(", ")}.` : "The client form has required questions with no answer."} Fill it in
      before the interview can be booked.{" "}
      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => onFill(submission)}>
        Fill client form
      </Button>
    </ErrorNote>
  );
}
