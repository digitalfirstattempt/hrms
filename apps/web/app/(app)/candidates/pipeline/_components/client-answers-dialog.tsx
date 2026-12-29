"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ClientFieldInputs } from "@/components/patterns/client-field-inputs";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { todayInIndia } from "@/lib/datetime";
import { ClientFormDetailInputs } from "./client-form-detail-inputs";
import { ClientFormSummary } from "./client-form-summary";
import { detailInputsBody, type DetailInputs } from "./client-form-details";
import { clientAnswersBody, clientFieldErrors, clientFormSummary, storedAnswerMap } from "./interested-flow";
import { useClientFormBasics, useUpdateClientAnswers, type Submission } from "./queries";

/**
 * Fill client form (T-2465): the client's live form fields, starting from the stored answers. Saving replaces them; the
 * API notes the change on the candidate and keeps answers to fields removed since. The details of the form the candidate
 * lacks are asked first and saved on the candidate (T-2540, D-22533). What is known about the candidate shows above them,
 * read only, as in Add to requirement (T-2564); the form can still be filled when that cannot be read.
 */
export function ClientAnswersDialog({
  submission,
  onOpenChange,
  onSaved,
}: {
  submission: Submission | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  return (
    <Dialog open={submission !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {submission && <ClientAnswersForm
            key={submission.id}
            submission={submission}
            onDone={() => onOpenChange(false)}
            onSaved={onSaved}
          />}
      </DialogContent>
    </Dialog>
  );
}

function ClientAnswersForm({ submission, onDone, onSaved }: { submission: Submission; onDone: () => void; onSaved?: () => void }) {
  const update = useUpdateClientAnswers();
  const fields = submission.clientFields;
  const [answers, setAnswers] = useState<Record<string, string>>(() => storedAnswerMap(submission.clientFieldAnswers));
  const [tried, setTried] = useState(false);
  const [details, setDetails] = useState<DetailInputs>({});
  const missing = submission.missingCandidateDetails;
  const errors = tried ? clientFieldErrors(fields, answers) : {};
  const detailErrors = tried ? detailInputsBody(missing, details, todayInIndia()).errors : {};

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    const filled = detailInputsBody(missing, details, todayInIndia());
    if (Object.keys(clientFieldErrors(fields, answers)).length > 0 || Object.keys(filled.errors).length > 0) return;
    update.mutate(
      { id: submission.id, body: { clientFieldAnswers: clientAnswersBody(fields, answers) ?? {}, ...(missing.length > 0 ? { candidateDetails: filled.body } : {}) } },
      {
        onSuccess: () => {
          toast.success("Client form saved. The change is noted on the candidate.");
          onSaved?.();
          onDone();
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={update.error} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Fill client form</DialogTitle>
        <DialogDescription>
          {submission.candidate.name} for {submission.requirement.title} · {submission.requirement.client.name}
        </DialogDescription>
      </DialogHeader>
      <KnownDetails submissionId={submission.id} requirementTitle={submission.requirement.title} />
      <ClientFormDetailInputs
        idPrefix={`client-answers-${submission.id}`}
        missing={missing}
        inputs={details}
        errors={detailErrors}
        onChange={(next) => setDetails((current) => ({ ...current, ...next }))}
      />
      <ClientFieldInputs
        idPrefix={`client-answers-${submission.id}`}
        fields={fields}
        answers={answers}
        errors={errors}
        onChange={(fieldId, value) => setAnswers((current) => ({ ...current, [fieldId]: value }))}
      />
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save client form"}
        </Button>
      </DialogFooter>
    </Form>
  );
}

/** The candidate's known details, or why they could not be read; a placeholder keeps their room while they load. */
function KnownDetails({ submissionId, requirementTitle }: { submissionId: string; requirementTitle: string }) {
  const { data, error, refetch } = useClientFormBasics(submissionId);
  if (data) return <ClientFormSummary rows={clientFormSummary(data, requirementTitle)} />;
  if (error) return <LoadError error={error} compact onRetry={() => void refetch()} />;
  return (
    <div role="status" aria-label="Loading the candidate's details">
      <Skeleton className="h-80" />
    </div>
  );
}
