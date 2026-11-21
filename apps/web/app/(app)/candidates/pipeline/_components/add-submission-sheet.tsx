"use client";

import { useState } from "react";
import { PIPELINE_GATE_OUTCOME, notInterestedMessage } from "@fa/shared";
import { toast } from "sonner";
import { PrescreenAnswers, firstUnanswered, usePrescreenQuestions } from "@/components/patterns/prescreen-answers";
import { ErrorNote } from "@/components/patterns/error-note";
import { OptionPicker, useSettledSearch, type PickerOption, type PickerProps } from "@/components/patterns/option-picker";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode, requirementCode } from "@/lib/codes";
import { useCandidateOptions, useCreateSubmission, useDuplicateCheck, type Submission } from "./queries";

/** "Add to pipeline": put one of your candidates forward for an open requirement you work on. It starts at Interested. */
export function AddSubmissionSheet({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (submission: Submission) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Add to pipeline</SheetTitle>
          <SheetDescription>Put a candidate forward for an open requirement. They start at Interested.</SheetDescription>
        </SheetHeader>
        {open && <AddForm onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function AddForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: (submission: Submission) => void }) {
  const create = useCreateSubmission();
  const [candidate, setCandidate] = useState<PickerOption | null>(null);
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  const [errors, setErrors] = useState<{ candidate?: string; requirement?: string }>({});
  // Answers to the chosen requirement's pre-screening questions (T-888), by question id.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  // The API's one-sentence refusal (a field the client requires is missing on the candidate, T-2316) stays beside the form.
  const [refused, setRefused] = useState<string | null>(null);
  const questions = usePrescreenQuestions(requirement?.id ?? null);
  // T-1646: a hint only; the API refuses a repeat application and a joined candidate again on save.
  const duplicates = useDuplicateCheck(candidate?.id ?? null, requirement?.id ?? null).data;
  // The candidate-only check decides whether the requirement step shows; it does not reload when a requirement is chosen.
  const gate = useDuplicateCheck(candidate?.id ?? null, null).data;
  const interested = gate?.lastContactOutcome === PIPELINE_GATE_OUTCOME;
  // T-2057: only a candidate whose latest contact is Interested can be put forward; the API refuses the rest too.
  const notInterested = duplicates !== undefined && duplicates.lastContactOutcome !== PIPELINE_GATE_OUTCOME;
  const blocked = duplicates?.joined || notInterested || (requirement !== null && duplicates?.alreadyOnThisJob);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors({
      candidate: candidate ? undefined : "Choose a candidate.",
      requirement: requirement ? undefined : "Choose a requirement.",
    });
    setTried(true);
    if (!candidate || !requirement || !interested) return;
    // The API enforces the same rules; this only saves a round trip. Wait for the questions before sending.
    if (!questions.data || firstUnanswered(questions.data.items, answers)) return;
    setRefused(null);
    const ids = new Set(questions.data.items.map((q) => q.id));
    create.mutate(
      {
        candidateId: candidate.id,
        requirementId: requirement.id,
        answers: Object.entries(answers)
          .filter(([questionId, answer]) => ids.has(questionId) && answer.trim())
          .map(([questionId, answer]) => ({ questionId, answer })),
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.candidate.name} added to the pipeline for ${saved.requirement.title}.`);
          onSaved(saved);
        },
        onError: (e) => setRefused(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
      <CandidatePicker
        selected={candidate}
        onSelect={(chosen) => {
          setCandidate(chosen);
          setRefused(null);
        }}
        error={errors.candidate}
      />
      {gate && !interested && <ErrorNote>{notInterestedMessage(gate.lastContactOutcome)}</ErrorNote>}
      {interested && (
        <RequirementPicker
            selected={requirement}
          onSelect={(chosen) => {
            setRequirement(chosen);
            setRefused(null);
            setAnswers({});
            setTried(false);
          }}
          error={errors.requirement}
        />
      )}
      {interested && requirement && <RequiredFieldsNote fields={requirement.requiredFields ?? []} />}
      {duplicates?.joined && <ErrorNote>This candidate has already joined, so they cannot be put forward again.</ErrorNote>}
      {requirement && duplicates?.alreadyOnThisJob && <ErrorNote>This candidate is already in the pipeline for this requirement.</ErrorNote>}
      {duplicates && <ActiveElsewhereNote others={duplicates.activeElsewhere} hidden={duplicates.activeElsewhereHidden} />}
      <PrescreenAnswers requirementId={interested ? (requirement?.id ?? null) : null} answers={answers} onChange={setAnswers} showErrors={tried} />
      {refused && <ErrorNote>{refused}</ErrorNote>}
      <SheetFooter className="flex-row justify-end p-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending || Boolean(blocked) || (requirement !== null && !questions.data)}>
          {create.isPending ? "Adding…" : "Add to pipeline"}
        </Button>
      </SheetFooter>
    </form>
  );
}

type Others = { requirement: { code: number; title: string } }[];

/** T-1725: other live jobs the caller sees by name; jobs the scope hides only as a count, never a code, title or client. */
export function ActiveElsewhereNote({ others, hidden }: { others: Others; hidden: number }) {
  if (others.length > 0) {
    return (
      <ErrorNote tone="warning">
        Also active for {others.map((o) => `${requirementCode(o.requirement.code)} ${o.requirement.title}`).join(", ")}
        {hidden > 0 && ` and ${hidden} more job${hidden === 1 ? "" : "s"} you cannot see`}.
      </ErrorNote>
    );
  }
  if (hidden > 0) {
    return (
      <ErrorNote tone="warning">
        This candidate is also active on {hidden === 1 ? "another job" : `${hidden} other jobs`} handled by someone else.
      </ErrorNote>
    );
  }
  return null;
}

/** Your candidates (`GET /candidates`, one small page). */
function CandidatePicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending } = useCandidateOptions(search.q);
  return (
    <OptionPicker
      {...props}
      id="add-candidate"
      label="Candidate"
      placeholder="Search name, phone or CAND-0001"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((c) => ({
        id: c.id,
        title: c.name,
        detail: [candidateCode(c.code), c.currentCompany].filter(Boolean).join(" · "),
      }))}
      emptyHint="No candidates of yours match. Add the candidate in Candidates first."
    />
  );
}
