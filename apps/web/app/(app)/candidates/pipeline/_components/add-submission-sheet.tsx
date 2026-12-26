"use client";

import { useState } from "react";
import {
  CANDIDATE_SKILLS_MAX,
  CLIENT_NOT_APPROVED_FOR_REQUIREMENT,
  CLIENT_SUBMISSION_FIELD_LABEL,
  notInterestedMessage,
  type ClientFormDetail,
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
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode, requirementCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/datetime";
import { mutateThen } from "@/lib/mutate-then";
import { useCan } from "@/lib/permissions";
import { RESUME_ACCEPT } from "@/lib/resume-file";
import { useUpdateCandidate, useUploadResume } from "../../_components/queries";
import { AddClientQuestionButton } from "@/app/(app)/clients/_components/client-questions-inline";
import { InlineClientForm } from "./inline-client-form";
import { InlineRequirementForm } from "./inline-requirement-form";
import { ClientFormDetailInputs } from "./client-form-detail-inputs";
import { detailInputsBody, type DetailInputs } from "./client-form-details";
import {
  bookingDetails,
  clientAnswersBody,
  clientFieldErrors,
  clientFieldsAnswered,
  clientFieldsOf,
  clientFormSummary,
  clientSource,
  fieldInputsBody,
  flowStep,
  gateOpen,
  interviewBookingBody,
  interviewProblem,
  missingFieldsOf,
  showAddClient,
  showAddRequirement,
  stepShown,
  withClientField,
  type FieldInputs,
} from "./interested-flow";
import { InterviewInputs } from "./interview-inputs";
import { useCandidateFields, useCandidateOptions, useCreateSubmission, useDuplicateCheck, type Submission } from "./queries";

/** The candidate the sheet is opened for (an Interested contact, T-2356); the candidate picker is skipped. */
type FixedCandidate = { id: string; name: string };

/**
 * "Add to pipeline" / "Add to requirement": put a candidate forward for an open requirement, picking the client first, then
 * its requirement (T-2356, D-22356). Every role picks the client (T-2459, D-22459): someone who may not read clients (a
 * Recruiter) picks from the clients of their open requirements; Add client and Add requirement are inline for those who may
 * create them. The client's mandatory fields the candidate lacks are asked here and saved on the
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
  const canViewClients = useCan("clients", "view");
  const canCreateClients = useCan("clients", "create");
  const canCreateRequirements = useCan("requirements", "create");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{candidate ? "Add to requirement" : "Add to pipeline"}</SheetTitle>
          <SheetDescription>
            {candidate
              ? `Put ${candidate.name} forward: pick the client, then the requirement. Add an interview date to schedule round 1.`
              : "Put a candidate forward: pick the client, then its open requirement. They start at Interested."}
          </SheetDescription>
        </SheetHeader>
        {open && (
          <AddForm
            fixed={candidate}
            canViewClients={canViewClients}
            canCreateClients={canCreateClients}
            canCreateRequirements={canCreateRequirements}
            onCancel={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function AddForm({
  fixed,
  canViewClients,
  canCreateClients,
  canCreateRequirements,
  onCancel,
  onSaved,
}: {
  fixed?: FixedCandidate;
  /** False for someone who may not read clients: the client step lists the clients of their open requirements. */
  canViewClients: boolean;
  canCreateClients: boolean;
  canCreateRequirements: boolean;
  onCancel: () => void;
  onSaved: (submission: Submission) => void;
}) {
  const create = useCreateSubmission();
  const update = useUpdateCandidate();
  const upload = useUploadResume();
  const [candidate, setCandidate] = useState<PickerOption | null>(fixed ? { id: fixed.id, title: fixed.name, detail: "" } : null);
  const [client, setClient] = useState<PickerOption | null>(null);
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  // Inline Add client / Add requirement (T-2459): which form is open, and whether the chosen client still waits for approval.
  const [adding, setAdding] = useState<"client" | "requirement" | null>(null);
  const [clientPending, setClientPending] = useState(false);
  const [errors, setErrors] = useState<{ candidate?: string; client?: string; requirement?: string; interview?: string }>({});
  // Answers to the chosen requirement's pre-screening questions (T-888), by question id.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // What is typed for the client's fields the candidate lacks (T-2356), and the sentence per field that is not right.
  const [inputs, setInputs] = useState<FieldInputs>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ClientSubmissionField, string>>>({});
  // The details of the client form the candidate lacks, asked once an interview day is given (T-2540).
  const [details, setDetails] = useState<DetailInputs>({});
  const [detailErrors, setDetailErrors] = useState<Partial<Record<ClientFormDetail, string>>>({});
  // Answers to the client's own submission fields (T-2457), by field id, and the sentence per field that blocks.
  const [clientAnswers, setClientAnswers] = useState<Record<string, string>>({});
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  // Optional round 1: a day, a time (empty = not known yet, T-2157) and the mode.
  const [interviewDay, setInterviewDay] = useState("");
  const [interviewTime, setInterviewTime] = useState("");
  const [interviewMode, setInterviewMode] = useState<InterviewMode | "">("");
  // Who interviews and, in person, where (T-2458); both optional and sent only with a date.
  const [interviewer, setInterviewer] = useState("");
  const [interviewLocation, setInterviewLocation] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  // The API's one-sentence refusal (a field the client requires is missing on the candidate, T-2316) stays beside the form.
  const [refused, setRefused] = useState<string | null>(null);
  const questions = usePrescreenQuestions(requirement?.id ?? null);
  // T-1646: a hint only; the API refuses a repeat application and a joined candidate again on save.
  const duplicates = useDuplicateCheck(candidate?.id ?? null, requirement?.id ?? null).data;
  // The candidate-only check decides whether the next steps show; it does not reload when a requirement is chosen.
  const gate = useDuplicateCheck(candidate?.id ?? null, null).data;
  const interested = gateOpen(gate);
  const step = flowStep({ candidateId: candidate?.id ?? null, interested, clientId: client?.id ?? null, requirementId: requirement?.id ?? null });
  const candidateFields = useCandidateFields(requirement ? (candidate?.id ?? null) : null);
  const missing = requirement ? missingFieldsOf(candidateFields.data, requirement.requiredFields ?? []) : [];
  const clientFields = clientFieldsOf(requirement);
  const missingDetails = bookingDetails(candidateFields.data, missing, interviewDay !== "");
  // T-2057: only a candidate whose latest contact is Interested, or a vendor's (T-2538), can be put forward; the API refuses the rest too.
  const notInterested = duplicates !== undefined && !gateOpen(duplicates);
  const blocked = duplicates?.joined || notInterested || (requirement !== null && duplicates?.alreadyOnThisJob);
  const pending = saving || create.isPending;

  const chooseClient = (chosen: PickerOption | null, pending: boolean) => {
    setClient(chosen);
    setClientPending(pending);
    setAdding(null);
    setRequirement(null);
    setRefused(null);
    setAnswers({});
    setTried(false);
  };

  const chooseRequirement = (chosen: PickerOption | null) => {
    setRequirement(chosen);
    setAdding(null);
    setRefused(null);
    setAnswers({});
    setClientAnswers({});
    setClientErrors({});
    setInputs({});
    setFieldErrors({});
    setDetailErrors({});
    setTried(false);
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const interviewError = interviewProblem(interviewDay, interviewTime, interviewMode, { interviewer, location: interviewMode === "IN_PERSON" ? interviewLocation : "" });
    setErrors({
      candidate: candidate ? undefined : "Choose a candidate.",
      client: client ? undefined : "Choose a client.",
      requirement: requirement ? undefined : "Choose a requirement.",
      interview: interviewError,
    });
    setTried(true);
    if (!candidate || !client || !requirement || !interested || interviewError) return;
    // The API enforces the same rules; this only saves a round trip. Wait for the questions and the candidate before sending.
    if (!questions.data || firstUnanswered(questions.data.items, answers) || missing === null) return;
    const fields = fieldInputsBody(missing, inputs);
    setFieldErrors(fields.errors);
    const clientProblems = clientFieldErrors(clientFields, clientAnswers, interviewDay !== "");
    setClientErrors(clientProblems);
    const detail = detailInputsBody(missingDetails, details, todayInIndia());
    setDetailErrors(detail.errors);
    if ([fields.errors, clientProblems, detail.errors].some((e) => Object.keys(e).length > 0)) return;
    setRefused(null);
    setSaving(true);
    try {
      // The client's fields go on the candidate first; the submission is checked against the saved candidate.
      const body = { ...fields.body, ...detail.body };
      if (Object.keys(body).length > 0) await update.mutateAsync({ id: candidate.id, body });
      if (missing.includes("resume") && inputs.resume) await upload.mutateAsync({ id: candidate.id, file: inputs.resume });
    } catch (e) {
      setRefused(errorMessage(e));
      return;
    } finally {
      setSaving(false);
    }
    const ids = new Set(questions.data.items.map((q) => q.id));
    const booking = interviewDay !== "";
    // The refresh can take the row this sheet was opened from off the list (T-2543), so the callbacks must outlive it.
    void mutateThen(
      create,
      {
        candidateId: candidate.id,
        requirementId: requirement.id,
        answers: Object.entries(answers)
          .filter(([questionId, answer]) => ids.has(questionId) && answer.trim())
          .map(([questionId, answer]) => ({ questionId, answer })),
        clientFieldAnswers: clientAnswersBody(clientFields, clientAnswers),
        ...interviewBookingBody({ day: interviewDay, time: interviewTime, mode: interviewMode, interviewer, location: interviewLocation }),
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
    <form onSubmit={(event) => void onSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <SheetBody>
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
              setDetails({});
              setDetailErrors({});
            }}
            error={errors.candidate}
          />
        )}
        {gate && !interested && <ErrorNote>{notInterestedMessage(gate.lastContactOutcome)}</ErrorNote>}
        {stepShown(step, "client") && (
          <div className="grid gap-2">
            <ClientPicker
              source={clientSource(canViewClients)}
              selected={client}
              onSelect={(chosen) => {
                chooseClient(chosen, false);
              }}
              error={errors.client}
            />
            {showAddClient(canCreateClients) &&
              (adding === "client" ? (
                <InlineClientForm
                  onCreated={(created) => chooseClient({ id: created.id, title: created.title, detail: created.detail }, !created.approved)}
                  onCancel={() => setAdding(null)}
                />
              ) : (
                <Button type="button" variant="link" size="sm" className="justify-self-start px-0" onClick={() => setAdding("client")}>
                  Add client
                </Button>
              ))}
          </div>
        )}
        {stepShown(step, "requirement") && client && (
          <div className="grid gap-2">
            <RequirementPicker key={client.id} clientId={client.id} selected={requirement} onSelect={chooseRequirement} error={errors.requirement} />
            {showAddRequirement(canCreateRequirements, client !== null) &&
              (clientPending ? (
                <ErrorNote tone="warning">{CLIENT_NOT_APPROVED_FOR_REQUIREMENT}</ErrorNote>
              ) : adding === "requirement" ? (
                <InlineRequirementForm clientId={client.id} onCreated={chooseRequirement} onCancel={() => setAdding(null)} />
              ) : (
                <Button type="button" variant="link" size="sm" className="justify-self-start px-0" onClick={() => setAdding("requirement")}>
                  Add requirement
                </Button>
              ))}
          </div>
        )}
        {stepShown(step, "details") && requirement && <RequiredFieldsNote fields={requirement.requiredFields ?? []} />}
        {stepShown(step, "details") && candidateFields.error && <ErrorNote>{errorMessage(candidateFields.error)}</ErrorNote>}
        {stepShown(step, "details") && requirement && candidateFields.data && <ClientFormSummary rows={clientFormSummary(candidateFields.data, requirement.title)} />}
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
        {stepShown(step, "details") && requirement && client && (
          // T-2460: the Owner or the client's Manager adds a question here; it is asked at once (required ones block Add).
          <AddClientQuestionButton clientId={client.id} onAdded={(field) => setRequirement((prev) => withClientField(prev, field))} />
        )}
        {duplicates?.joined && <ErrorNote>This candidate has already joined, so they cannot be put forward again.</ErrorNote>}
        {requirement && duplicates?.alreadyOnThisJob && <ErrorNote>This candidate is already in the pipeline for this requirement.</ErrorNote>}
        {duplicates && <ActiveElsewhereNote others={duplicates.activeElsewhere} hidden={duplicates.activeElsewhereHidden} />}
        <PrescreenAnswers requirementId={interested ? (requirement?.id ?? null) : null} answers={answers} onChange={setAnswers} showErrors={tried} />
        {stepShown(step, "details") && (
          <InterviewInputs
            idPrefix="add"
            value={{ day: interviewDay, time: interviewTime, mode: interviewMode, interviewer, location: interviewLocation }}
            onChange={(next) => {
              if (next.day !== undefined) setInterviewDay(next.day);
              if (next.time !== undefined) setInterviewTime(next.time);
              if (next.mode !== undefined) setInterviewMode(next.mode);
              if (next.interviewer !== undefined) setInterviewer(next.interviewer);
              if (next.location !== undefined) setInterviewLocation(next.location);
            }}
            error={errors.interview}
          />
        )}
        {stepShown(step, "details") && (
          <ClientFormDetailInputs
            idPrefix="add"
            missing={missingDetails}
            inputs={details}
            errors={detailErrors}
            onChange={(next) => {
              setDetails((prev) => ({ ...prev, ...next }));
              setDetailErrors({});
            }}
          />
        )}
        {refused && <ErrorNote>{refused}</ErrorNote>}
      </SheetBody>
      <SheetFooter>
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

/** The client form's known basics, read-only (T-2467): the inputs below ask only for what is still missing. */
function ClientFormSummary({ rows }: { rows: { label: string; value: string | null }[] }) {
  return (
    <section aria-label="Client form" className="grid gap-2 rounded-lg border bg-muted/40 p-3">
      <h3 className="text-sm font-medium">Client form</h3>
      <p className="text-xs text-muted-foreground">Filled from the candidate. Change these on the candidate&apos;s profile.</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className={row.value === null ? "text-muted-foreground" : "break-words"}>{row.value ?? "Not given"}</dd>
          </div>
        ))}
      </dl>
    </section>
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

/** Your candidates (`GET /candidates`, one small page). One you may only read is left out: the API refuses to put it forward (T-2529). */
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
      options={data?.items
        .filter((c) => c.canEdit !== false)
        .map((c) => ({
          id: c.id,
          title: c.name,
          detail: [candidateCode(c.code), c.currentCompany].filter(Boolean).join(" · "),
        }))}
      emptyHint="No candidates of yours match. Add the candidate in Candidates first."
    />
  );
}
