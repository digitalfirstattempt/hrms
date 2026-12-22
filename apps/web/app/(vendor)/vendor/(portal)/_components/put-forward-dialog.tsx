"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import type { CustomTexts } from "@/lib/custom-fields";
import { type Answers, blankQuestion, type Choice, clientProblem, RequirementAnswers, requirementPayload } from "./requirement-answers";
import { usePutForward, useSubmissionLimits, type VendorSubmission } from "./queries";
import { capReached, formatCapUse } from "@/lib/vendor-caps";

/**
 * "Put forward" for a candidate that is saved but in no requirement yet (T-881, D-180): pick an assigned requirement and
 * answer its questions and its client's own (T-2457a), and fill the agency's required custom fields when the job has any (T-2406). The API runs the quality gates and answers with the sentence that says what is missing, which
 * stays in the dialog (not only a toast) so the vendor can fix an answer and try again.
 */
export function PutForwardDialog({ submission, onOpenChange }: { submission: VendorSubmission | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={submission !== null} onOpenChange={onOpenChange}>
      <DialogContent>{submission && <PutForwardForm key={submission.id} submission={submission} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function PutForwardForm({ submission, onDone }: { submission: VendorSubmission; onDone: () => void }) {
  const put = usePutForward();
  const [requirement, setRequirement] = useState<Choice | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);
  // The job's required custom fields (T-2406, D-22406).
  const [customTexts, setCustomTexts] = useState<CustomTexts>({});
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  // The client's own questions (T-2457a, D-22502): marked once a send was tried.
  const [clientAnswers, setClientAnswers] = useState<Answers>({});
  const [triedClient, setTriedClient] = useState(false);
  const limits = useSubmissionLimits().data;
  const chosen = requirement ? limits?.jobs.find((j) => j.requirementId === requirement.id) : undefined;

  const onSubmit = () => {
    if (!requirement) {
      setProblem("Choose the requirement.");
      return;
    }
    const blank = blankQuestion(requirement.questions, answers);
    setQuestionError(blank);
    setProblem(null);
    const clientBlocks = clientProblem(requirement.clientFields, clientAnswers) !== null;
    setTriedClient(clientBlocks);
    if (blank || clientBlocks) return;
    const chosen = requirementPayload(requirement, answers, customTexts, clientAnswers);
    setCustomErrors(chosen.errors ?? {});
    if (!chosen.payload) return;
    put.mutate(
      { id: submission.id, requirement: chosen.payload },
      {
        onSuccess: () => {
          toast.success(`${submission.name} submitted.`);
          onDone();
        },
        onError: (error) => setProblem(errorMessage(error)),
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Put {submission.name} forward</DialogTitle>
        <DialogDescription>Choose one of your available requirements and answer its questions.</DialogDescription>
      </DialogHeader>
      <div className="grid min-w-0 gap-4">
        <RequirementAnswers
          value={requirement}
          onChange={setRequirement}
          answers={answers}
          onAnswers={setAnswers}
          questionError={questionError}
          customTexts={customTexts}
          onCustomTexts={setCustomTexts}
          customErrors={customErrors}
          clientAnswers={clientAnswers}
          onClientAnswers={setClientAnswers}
          showClientErrors={triedClient}
        />
        {limits && (limits.maxActiveJobs !== null || limits.maxOpenPerJob !== null) && (
          <p className="text-sm text-muted-foreground">
            {limits.maxActiveJobs !== null && (
              <span className={capReached(limits.activeJobs, limits.maxActiveJobs) ? "text-danger" : undefined}>
                Jobs you have candidates on: <span className="tabular">{formatCapUse(limits.activeJobs, limits.maxActiveJobs)}</span>.{" "}
              </span>
            )}
            {limits.maxOpenPerJob !== null && (
              <span className={capReached(chosen?.openSubmissions ?? 0, limits.maxOpenPerJob) ? "text-danger" : undefined}>
                {requirement ? "Open candidates on this job" : "Open candidates allowed per job"}:{" "}
                <span className="tabular">{requirement ? formatCapUse(chosen?.openSubmissions ?? 0, limits.maxOpenPerJob) : limits.maxOpenPerJob}</span>.
              </span>
            )}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={put.isPending} onClick={onSubmit}>
          {put.isPending ? "Submitting…" : "Put forward"}
        </Button>
      </DialogFooter>
    </>
  );
}
