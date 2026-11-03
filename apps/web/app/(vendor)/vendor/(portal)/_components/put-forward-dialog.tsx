"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/errors";
import { type Answers, answersBody, blankQuestion, type Choice, RequirementAnswers } from "./requirement-answers";
import { usePutForward, type VendorSubmission } from "./queries";

/**
 * "Put forward" for a candidate that is saved but in no requirement yet (T-881, D-180): pick an assigned requirement and
 * answer its questions. The API runs the quality gates and answers with the sentence that says what is missing, which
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

  const onSubmit = () => {
    if (!requirement) {
      setProblem("Choose the requirement.");
      return;
    }
    const blank = blankQuestion(requirement.questions, answers);
    setQuestionError(blank);
    setProblem(null);
    if (blank) return;
    put.mutate(
      { id: submission.id, requirement: { id: requirement.id, answers: answersBody(requirement.questions, answers) } },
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
        <RequirementAnswers value={requirement} onChange={setRequirement} answers={answers} onAnswers={setAnswers} questionError={questionError} />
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
