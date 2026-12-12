"use client";

import { useState } from "react";
import {
  CANDIDATE_SKILLS_MAX,
  CLIENT_SUBMISSION_FIELD_LABEL,
  PIPELINE_GATE_OUTCOME,
  notInterestedMessage,
  type ClientSubmissionField,
  type InterviewMode,
} from "@fa/shared";
import { toast } from "sonner";
import { PrescreenAnswers, firstUnanswered, usePrescreenQuestions } from "@/components/patterns/prescreen-answers";
import { ClientFieldInputs } from "@/components/patterns/client-field-inputs";
import { ClientPicker } from "@/components/patterns/client-picker";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { OptionPicker, useSettledSearch, type PickerOption, type PickerProps } from "@/components/patterns/option-picker";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode, requirementCode } from "@/lib/codes";
import { interviewTimeValue, todayInIndia } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { RESUME_ACCEPT } from "@/lib/resume-file";
import { useUpdateCandidate, useUploadResume } from "../../_components/queries";
import {
  clientAnswersBody,
  clientFieldErrors,
  clientFieldsAnswered,
  clientFieldsOf,
  fieldInputsBody,
  flowStep,
  interviewProblem,
  missingFieldsOf,
  stepShown,
  type FieldInputs,
} from "./interested-flow";
import { InterviewInputs } from "./interview-inputs";
import { useCandidateFields, useCandidateOptions, useCreateSubmission, useDuplicateCheck, type Submission } from "./queries";

/** The candidate the sheet is opened for (an Interested contact, T-2356); the candidate picker is skipped. */
type FixedCandidate = { id: string; name: string };

/**
 * "Add to pipeline" / "Add to requirement": put a candidate forward for an open requirement, picking the client first, then
 * its requirement (T-2356, D-22356). Someone who may not read clients (a Recruiter: `GET /clients` answers 403) has no
 * client step and picks from their own open requirements, which name the client (T-2395). The client's mandatory fields the candidate lacks are asked here and saved on the
 * candidate first; an optional interview date books round 1 with the submission. They start at Interested.
 */
export function AddSubmissionSheet({
  open,
  onOpenChange,
  onSaved,
  candidate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (submission: Submission) => void;
  candidate?: FixedCandidate;
}) {
  const pickClient = useCan("clients", "view");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{candidate ? "Add to requirement" : "Add to pipeline"}</SheetTitle>
          <SheetDescription>
            {candidate
              ? `Put ${candidate.name} forward: ${pickClient ? "pick the client, then the requirement" : "pick the requirement"}. Add an interview date to schedule round 1.`
              : "Put a candidate forward for an open requirement. They start at Interested."}
          </SheetDescription>
        </SheetHeader>
        {open && <AddForm fixed={candidate} pickClient={pickClient} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function AddForm({
  fixed,
  pickClient,
  onCancel,
  onSaved,
}: {
  fixed?: FixedCandidate;
  /** False for someone who may not read clients: the client step is left out. */
  pickClient: boolean;
  onCancel: () => void;
  onSaved: (submission: Submission) => void;
}) {
  const create = useCreateSubmission();
  const update = useUpdateCandidate();
  const upload = useUploadResume();
  const [candidate, setCandidate] = useState<PickerOption | null>(fixed ? { id: fixed.id, title: fixed.name, detail: "" } : null);
  const [client, setClient] = useState<PickerOption | null>(null);
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  const [errors, setErrors] = useState<{ candidate?: string; client?: string; requirement?: string; interview?: string }>({});
  // Answers to the chosen requirement's pre-screening questions (T-888), by question id.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // What is typed for the client's fields the candidate lacks (T-2356), and the sentence per field that is not right.
  const [inputs, setInputs] = useState<FieldInputs>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ClientSubmissionField, string>>>({});
  // Answers to the client's own submission fields (T-2457), by field id, and the sentence per field that blocks.
  const [clientAnswers, setClientAnswers] = useState<Record<string, string>>({});
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  // Optional round 1: a day, a time (empty = not known yet, T-2157) and the mode.
  const [interviewDay, setInterviewDay] = useState("");
  const [interviewTime, setInterviewTime] = useState("");
  const [interviewMode, setInterviewMode] = useState<InterviewMode | "">("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  // The API's one-sentence refusal (a field the client requires is missing on the candidate, T-2316) stays beside the form.
  const [refused, setRefused] = useState<string | null>(null);
  const questions = usePrescreenQuestions(requirement?.id ?? null);
  // T-1646: a hint only; the API refuses a repeat application and a joined candidate again on save.
  const duplicates = useDuplicateCheck(candidate?.id ?? null, requirement?.id ?? null).data;
  // The candidate-only check decides whether the next steps show; it does not reload when a requirement is chosen.
  const gate = useDuplicateCheck(candidate?.id ?? null, null).data;
  const interested = gate?.lastContactOutcome === PIPELINE_GATE_OUTCOME;
  const step = flowStep({ candidateId: candidate?.id ?? null, interested, clientId: client?.id ?? null, requirementId: requirement?.id ?? null, clientStep: pickClient });
  const candidateFields = useCandidateFields(requirement ? (candidate?.id ?? null) : null);
  const missing = requirement ? missingFieldsOf(candidateFields.data, requirement.requiredFields ?? []) : [];
  const clientFields = clientFieldsOf(requirement);
  // T-2057: only a candidate whose latest contact is Interested can be put forward; the API refuses the rest too.
  const notInterested = duplicates !== undefined && duplicates.lastContactOutcome !== PIPELINE_GATE_OUTCOME;
  const blocked = duplicates?.joined || notInterested || (requirement !== null && duplicates?.alreadyOnThisJob);
  const pending = saving || create.isPending;

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const interviewError = interviewProblem(interviewDay, interviewTime, interviewMode);
    setErrors({
      candidate: candidate ? undefined : "Choose a candidate.",
      client: client || !pickClient ? undefined : "Choose a client.",
      requirement: requirement ? undefined : "Choose a requirement.",
      interview: interviewError,
    });
    setTried(true);
    if (!candidate || (pickClient && !client) || !requirement || !interested || interviewError) return;
    // The API enforces the same rules; this only saves a round trip. Wait for the questions and the candidate before sending.
    if (!questions.data || firstUnanswered(questions.data.items, answers) || missing === null) return;
    const fields = fieldInputsBody(missing, inputs);
    setFieldErrors(fields.errors);
    const clientProblems = clientFieldErrors(clientFields, clientAnswers);
    setClientErrors(clientProblems);
    if (Object.keys(fields.errors).length > 0 || Object.keys(clientProblems).length > 0) return;
    setRefused(null);
    setSaving(true);
    try {
      // The client's fields go on the candidate first; the submission is checked against the saved candidate.
      if (fields.body) await update.mutateAsync({ id: candidate.id, body: fields.body });
      if (missing.includes("resume") && inputs.resume) await upload.mutateAsync({ id: candidate.id, file: inputs.resume });
    } catch (e) {
      setRefused(errorMessage(e));
      return;
    } finally {
      setSaving(false);
    }
    const ids = new Set(questions.data.items.map((q) => q.id));
    const booking = interviewDay !== "";
    create.mutate(
      {
        candidateId: candidate.id,
        requirementId: requirement.id,
        answers: Object.entries(answers)
          .filter(([questionId, answer]) => ids.has(questionId) && answer.trim())
          .map(([questionId, answer]) => ({ questionId, answer })),
        clientFieldAnswers: clientAnswersBody(clientFields, clientAnswers),
        ...(booking ? { interviewAt: interviewTimeValue(interviewDay, interviewTime), interviewMode: interviewMode || null } : {}),
      },
      {
        onSuccess: (saved) => {
          toast.success(
            booking
              ? `${saved.candidate.name} added for ${saved.requirement.title}, interview scheduled.`
              : `${saved.candidate.name} added to the pipeline for ${saved.requirement.title}.`,
          );
          onSaved(saved);
        },
        onError: (e) => setRefused(errorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
      {fixed ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Candidate:</span> <span className="font-medium">{fixed.name}</span>
        </p>
      ) : (
        <CandidatePicker
          selected={candidate}
          onSelect={(chosen) => {
            setCandidate(chosen);
            setRefused(null);
            setInputs({});
            setFieldErrors({});
          }}
          error={errors.candidate}
        />
      )}
      {gate && !interested && <ErrorNote>{notInterestedMessage(gate.lastContactOutcome)}</ErrorNote>}
      {pickClient && stepShown(step, "client") && (
        <ClientPicker
          selected={client}
          onSelect={(chosen) => {
            setClient(chosen);
            setRequirement(null);
            setRefused(null);
            setAnswers({});
            setTried(false);
          }}
          error={errors.client}
        />
      )}
      {stepShown(step, "requirement") && (client || !pickClient) && (
        <RequirementPicker
          key={client?.id ?? "all"}
          clientId={client?.id}
          selected={requirement}
          onSelect={(chosen) => {
            setRequirement(chosen);
            setRefused(null);
            setAnswers({});
            setClientAnswers({});
            setClientErrors({});
            setInputs({});
            setFieldErrors({});
            setTried(false);
          }}
          error={errors.requirement}
        />
      )}
      {stepShown(step, "details") && requirement && <RequiredFieldsNote fields={requirement.requiredFields ?? []} />}
      {stepShown(step, "details") && candidateFields.error && <ErrorNote>{errorMessage(candidateFields.error)}</ErrorNote>}
      {stepShown(step, "details") && missing && missing.length > 0 && (
        <MissingFieldInputs
          missing={missing}
          inputs={inputs}
          errors={fieldErrors}
          onChange={(next) => {
            setInputs((prev) => ({ ...prev, ...next }));
            setFieldErrors({});
          }}
        />
      )}
      {stepShown(step, "details") && requirement && (
        <ClientFieldInputs
          idPrefix="add"
          fields={clientFields}
          answers={clientAnswers}
          errors={clientErrors}
          onChange={(fieldId, value) => {
            setClientAnswers((prev) => ({ ...prev, [fieldId]: value }));
            setClientErrors((prev) => {
              const next = { ...prev };
              delete next[fieldId];
              return next;
            });
          }}
        />
      )}
      {duplicates?.joined && <ErrorNote>This candidate has already joined, so they cannot be put forward again.</ErrorNote>}
      {requirement && duplicates?.alreadyOnThisJob && <ErrorNote>This candidate is already in the pipeline for this requirement.</ErrorNote>}
      {duplicates && <ActiveElsewhereNote others={duplicates.activeElsewhere} hidden={duplicates.activeElsewhereHidden} />}
      <PrescreenAnswers requirementId={interested ? (requirement?.id ?? null) : null} answers={answers} onChange={setAnswers} showErrors={tried} />
      {stepShown(step, "details") && (
        <InterviewInputs
          idPrefix="add"
          value={{ day: interviewDay, time: interviewTime, mode: interviewMode }}
          onChange={(next) => {
            if (next.day !== undefined) setInterviewDay(next.day);
            if (next.time !== undefined) setInterviewTime(next.time);
            if (next.mode !== undefined) setInterviewMode(next.mode);
          }}
          error={errors.interview}
        />
      )}
      {refused && <ErrorNote>{refused}</ErrorNote>}
      <SheetFooter className="flex-row justify-end p-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || Boolean(blocked) || (requirement !== null && (!questions.data || missing === null || !clientFieldsAnswered(clientFields, clientAnswers)))}>
          {pending ? "Adding…" : fixed ? "Add to requirement" : "Add to pipeline"}
        </Button>
      </SheetFooter>
    </form>
  );
}

/** One required input per client field the candidate lacks (T-2356); saved on the candidate before the submission. */
function MissingFieldInputs({
  missing,
  inputs,
  errors,
  onChange,
}: {
  missing: readonly ClientSubmissionField[];
  inputs: FieldInputs;
  errors: Partial<Record<ClientSubmissionField, string>>;
  onChange: (next: FieldInputs) => void;
}) {
  const label = (field: ClientSubmissionField) => {
    const text = CLIENT_SUBMISSION_FIELD_LABEL[field];
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm font-medium">The client needs these before the candidate is put forward</legend>
      {missing.map((field) => {
        const id = `add-field-${field}`;
        const error = errors[field];
        if (field === "resume") {
          return (
            <Field key={field} id={id} label="Resume" required error={error} hint="PDF, DOC or DOCX, up to 2 MB.">
              <Input id={id} type="file" accept={RESUME_ACCEPT} onChange={(event) => onChange({ resume: event.target.files?.[0] ?? null })} />
            </Field>
          );
        }
        const common = { id, value: inputs[field] ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange({ [field]: event.target.value }) };
        switch (field) {
          case "currentCtc":
          case "expectedCtc":
            return (
              <Field key={field} id={id} label={`${label(field)} (₹ a year)`} required error={error}>
                <Input {...common} inputMode="decimal" placeholder="450000" autoComplete="off" className="tabular" />
              </Field>
            );
          case "noticePeriod":
            return (
              <Field key={field} id={id} label="Notice period (days)" required error={error}>
                <Input {...common} type="number" min={0} max={365} step={1} placeholder="30" className="tabular" />
              </Field>
            );
          case "dateOfBirth":
            return (
              <Field key={field} id={id} label="Date of birth" required error={error}>
                <Input {...common} type="date" max={todayInIndia()} className="tabular" />
              </Field>
            );
          case "skills":
            return (
              <Field key={field} id={id} label="Skills" required error={error}>
                <Input {...common} maxLength={CANDIDATE_SKILLS_MAX} placeholder="Tally, GST filing, Excel" autoComplete="off" />
              </Field>
            );
          case "currentLocation":
            return (
              <Field key={field} id={id} label="Current location" required error={error}>
                <Input {...common} maxLength={80} placeholder="Pune" />
              </Field>
            );
        }
      })}
    </fieldset>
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
