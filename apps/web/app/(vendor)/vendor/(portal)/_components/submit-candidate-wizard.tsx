"use client";

import { CANDIDATE_SECTOR_MAX } from "@fa/shared";
import { Briefcase, ClipboardCheck, FileUp, UserRound, UserPlus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { HelperPanel } from "@/components/patterns/helper-panel";
import { PinnedRecordCard } from "@/components/patterns/pinned-record-card";
import { ReviewCards } from "@/components/patterns/review-cards";
import { WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { useBeforeUnload } from "@/lib/before-unload";
import { askedFieldDef, customAnswersBody, type CustomFieldDef, type CustomTexts, customFieldsBody, customValueLabel, listOf, textOf } from "@/lib/custom-fields";
import { RESUME_ACCEPT } from "@/lib/resume-file";
import { vendorSubmissionHref } from "@/lib/vendor-portal-links";
import { useCurrentVendor } from "@/lib/vendor-session";
import { linkedJob, noticeLabel, NOTICE_CHOICES, pinnedJobRows } from "./format";
import { NotPutForward, ResumeNotUploaded, usePutForward, useRequirementChoices, useSubmissionForm, useSubmitCandidate, type VendorSubmission } from "./queries";
import { type Answers, blankQuestion, type Choice, clientProblem, customFieldProblems, RequirementAnswers, requirementPayload, toChoice } from "./requirement-answers";
import { SubmitConfirmDialog } from "./submit-confirm-dialog";
import {
  BLANK_SUBMIT_INPUT,
  continueFrom,
  firstFailingStep,
  firstStepWithFieldError,
  isDirty,
  isRequiredField,
  LAST_SUBMIT_STEP,
  reviewMissing,
  reviewSections,
  stepDone,
  stepValue,
  submitBody,
  SUBMIT_WIZARD_STEPS,
  validateStep,
  type SubmitErrors,
  type SubmitInput,
} from "./submit-wizard";

const STEP_ICON = { job: Briefcase, candidate: UserRound, resume: FileUp, review: ClipboardCheck } as const;

/** Where Cancel and the back link go. */
const JOBS_HREF = "/vendor/jobs";

/**
 * "Submit candidate" (T-2375, D-22375, spec PT-7, PT-8): four steps on `WizardLayout` (job, candidate, resume, review)
 * with the chosen job pinned in the right panel and a "Change" link back to step 1. `?job=<id>` (a job's Submit
 * candidate) chooses that job and opens the candidate step. The requests are the one-page form's, unchanged: the vendor,
 * owner and stage are never sent, the resume goes in a second request and the job in a third. A second click cannot
 * send twice, and leaving with typed text asks first.
 */
export function SubmitCandidateWizard() {
  const { agencyName } = useCurrentVendor();
  const router = useRouter();
  const submit = useSubmitCandidate();
  const retry = usePutForward();
  const [step, setStep] = useState(0);
  // The job is optional (T-708, D-090).
  const [requirement, setRequirement] = useState<Choice | null>(null);
  // A job's "Submit candidate" (`?job=<id>`, T-2372) chooses that job once the picker's list (same cache) has it.
  const jobId = useSearchParams().get("job");
  const jobs = useRequirementChoices("");
  const [presetJob, setPresetJob] = useState<string | null>(null);
  const linked = linkedJob(jobs.data?.items, jobId);
  if (linked && presetJob !== linked.id) {
    setPresetJob(linked.id);
    setRequirement(toChoice(linked));
    // The job is already chosen: start on the candidate, unless the vendor has moved on.
    if (step === 0) setStep(1);
  }
  const [answers, setAnswers] = useState<Answers>({});
  // The typed values of the job's required custom fields (T-2406), by field id.
  const [customTexts, setCustomTexts] = useState<CustomTexts>({});
  // The answers to the job's client's own questions (T-2457a), by field id.
  const [clientAnswers, setClientAnswers] = useState<Answers>({});
  const [input, setInput] = useState<SubmitInput>(BLANK_SUBMIT_INPUT);
  const [resume, setResume] = useState<File | null>(null);
  const [errors, setErrors] = useState<SubmitErrors>({});
  const [serverError, setServerError] = useState<unknown>(null);
  // A candidate that was saved but refused by a gate or an answer (T-881): only the job can be tried again.
  const [refused, setRefused] = useState<{ submission: VendorSubmission; message: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  // Set from the first click until the request fails: a second click or Enter sends nothing (the button's `disabled`
  // only arrives with the next render). It stays set after a save, while the page changes (T-2396).
  const sending = useRef(false);
  // The candidate is saved and the page is on its way to My submissions: the button stays busy until it gets there.
  const [leaving, setLeaving] = useState(false);
  const openSaved = (id: string) => {
    setLeaving(true);
    router.push(vendorSubmissionHref(id));
  };
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The agency's own questions (T-2511, D-22511). One the chosen job needs is asked with the job, not twice; both share the text.
  const form = useSubmissionForm();
  const asked = (form.data?.customFields ?? []).map(askedFieldDef);
  const askedHere = asked.filter((f) => !requirement?.requiredCustomFields.some((r) => r.id === f.id));
  const askedErrors = customAnswersBody(askedHere, customTexts).errors ?? {};
  const customProblems = requirement ? customFieldProblems(requirement.requiredCustomFields, customTexts) : {};
  const context = {
    resume,
    questionProblem: requirement ? blankQuestion(requirement.questions, answers) : null,
    clientProblem: requirement ? clientProblem(requirement.clientFields, clientAnswers) : null,
    customProblem: Object.values(customProblems)[0] ?? null,
    askedProblem: Object.values(askedErrors)[0] ?? null,
  };
  const choices = { jobLabel: requirement?.label ?? null, resumeName: resume?.name ?? null };
  // Once the candidate is saved there is nothing typed left to lose.
  const dirty = refused === null && !leaving && isDirty(input, resume, { ...answers, ...clientAnswers, ...typedTexts(customTexts) });
  useBeforeUnload(dirty);

  const set = (patch: Partial<SubmitInput>) => setInput((current) => ({ ...current, ...patch }));
  const focusFirstInvalid = () => requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  const go = (next: number, problems: SubmitErrors = {}) => {
    setErrors(problems);
    setStep(next);
  };
  // Focus follows the step: the first marked field when the step opened with problems, else the step's heading.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const marked = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (marked ?? headingRef.current)?.focus();
  }, [step]);

  const leave = (href: string) => (dirty ? setLeavingTo(href) : router.push(href));

  const send = () => {
    const body = submitBody(input);
    if (sending.current || !body || !resume) return;
    const chosen = requirement ? requirementPayload(requirement, answers, customTexts, clientAnswers) : null;
    const answered = customAnswersBody(asked, customTexts).body;
    // The steps before the review check these fields already.
    if (chosen?.errors || !answered) return;
    sending.current = true;
    setServerError(null);
    submit.mutate(
      {
        resume,
        requirement: chosen?.payload,
        body: { ...body, ...(Object.keys(answered).length > 0 && { customFields: answered }) },
      },
      {
        // The guard is not lifted on a save: the candidate exists, and a click while the page changes must send nothing.
        onSuccess: (saved) => {
          toast.success(`${saved.name} submitted.`);
          openSaved(saved.id);
        },
        onError: (error) => {
          if (error instanceof ResumeNotUploaded) {
            toast.warning(`${error.submission.name} was submitted, but the resume did not upload: ${error.message} Add it from My submissions.`);
            openSaved(error.submission.id);
            return;
          }
          sending.current = false;
          if (error instanceof NotPutForward) {
            // The candidate is saved; the notice offers the second try with the answers as they are now.
            setRefused({ submission: error.submission, message: error.message });
            return;
          }
          setServerError(error);
          const failed = error instanceof ApiError ? firstStepWithFieldError(error.fields) : null;
          if (failed !== null) go(failed);
        },
        onSettled: () => setConfirming(false),
      },
    );
  };

  const tryAgain = () => {
    if (!refused || !requirement || sending.current) return;
    // Select job's checks: the mandatory questions and the client's own, which a refetch may have added to.
    const problems = validateStep(0, input, context);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    setErrors({});
    const chosen = requirementPayload(requirement, answers, customTexts, clientAnswers);
    if (!chosen.payload) return;
    sending.current = true;
    retry.mutate(
      { id: refused.submission.id, requirement: chosen.payload },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} submitted.`);
          openSaved(saved.id);
        },
        onError: (error) => {
          sending.current = false;
          setRefused({ ...refused, message: errorMessage(error) });
        },
      },
    );
  };

  const onContinue = () => {
    // Saved and leaving, or a request in flight: Enter in the form must not ask to confirm again.
    if (sending.current) return;
    if (refused) {
      tryAgain();
      return;
    }
    if (step < LAST_SUBMIT_STEP) {
      // This step and the ones before it: a job chosen by a link opened the candidate step, so Select job (its
      // mandatory questions) is checked here too (T-2396).
      const next = continueFrom(step, input, context);
      if (next.step === step) {
        setErrors(next.errors);
        focusFirstInvalid();
        return;
      }
      go(next.step, next.errors);
      return;
    }
    // A tab can open the review past an unfinished step: check every step before asking to confirm.
    const failing = firstFailingStep(input, context);
    if (failing) {
      go(failing.step, failing.errors);
      return;
    }
    setConfirming(true);
  };

  const steps: WizardStep[] = SUBMIT_WIZARD_STEPS.map((s, index) => ({
    key: s.key,
    label: s.label,
    subtitle: s.subtitle,
    icon: STEP_ICON[s.key],
    value: stepDone(index, step, input, context) ? stepValue(index, input, choices) : null,
  }));

  const questions = (
    <RequirementAnswers
      optional
      value={requirement}
      onChange={setRequirement}
      answers={answers}
      onAnswers={setAnswers}
      questionError={errors.questions}
      customTexts={customTexts}
      onCustomTexts={setCustomTexts}
      customErrors={errors.customFields === undefined ? {} : customProblems}
      clientAnswers={clientAnswers}
      onClientAnswers={setClientAnswers}
      showClientErrors={errors.clientFields !== undefined}
      hint={`Pick the job this candidate is for, or leave it open for ${agencyName} to place them.`}
    />
  );

  return (
    <>
      <Form
        ref={formRef}
        error={serverError}
        aria-label="Submit a candidate"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onContinue();
        }}
      >
        <WizardLayout
          breadcrumb={[{ label: "Dashboard", href: "/vendor" }, { label: "Submit candidate" }]}
          title="Submit candidate"
          subtitle="Send a candidate who agreed to be represented by your agency."
          back={{ label: "Back to jobs", href: JOBS_HREF }}
          onBack={leave}
          steps={steps}
          current={step}
          done={(index) => stepDone(index, step, input, context)}
          // Earlier steps open from the tabs; later ones only through Continue, which checks the step first.
          reachable={(index) => refused === null && index <= step}
          onSelect={(index) => go(index)}
          headingRef={headingRef}
          panel={
            requirement ? (
              <PinnedRecordCard icon={Briefcase} overline="Job" title={requirement.job.title} rows={pinnedJobRows(requirement.job)} onChange={refused || step === 0 ? undefined : () => go(0)} />
            ) : (
              <HelperPanel
                icon={UserPlus}
                title="A new submission"
                line={`A candidate you send to ${agencyName}, for one of your jobs or for any that fits.`}
                steps={SUBMIT_WIZARD_STEPS}
                current={step}
                done={(index) => stepDone(index, step, input, context)}
                tips={[
                  "Send only candidates who agreed to be represented by your agency.",
                  `A phone or email ${agencyName} already has is refused.`,
                  "You follow every step in My submissions.",
                ]}
              />
            )
          }
          onCancel={() => leave(refused ? vendorSubmissionHref(refused.submission.id) : JOBS_HREF)}
          onPrevious={refused ? undefined : () => go(step - 1)}
          continueLabel={step === LAST_SUBMIT_STEP - 1 ? "Continue to review" : "Continue"}
          finalLabel={refused ? "Try again" : "Submit candidate"}
          pending={submit.isPending || retry.isPending || leaving}
          pendingLabel={refused ? "Trying…" : "Submitting…"}
        >
          {step === 0 && (
            <>
              {questions}
              {jobs.data?.total === 0 && (
                <p className="text-sm text-muted-foreground">No job is shared with you yet. Continue to send the candidate for {agencyName} to place.</p>
              )}
            </>
          )}
          {step === 1 && (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                <Field id="name" label="Full name" required={isRequiredField("name")} error={errors.name}>
                  <Input id="name" name="name" maxLength={120} autoComplete="off" placeholder="Candidate name" value={input.name} onChange={(e) => set({ name: e.target.value })} {...invalidProps("name", errors.name ?? null)} />
                </Field>
                <Field id="phone" label="Mobile" required={isRequiredField("phone")} error={errors.phone}>
                  <Input
                    id="phone"
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="+91 98765 43210"
                    className="tabular"
                    value={input.phone}
                    onChange={(e) => set({ phone: e.target.value })}
                    {...invalidProps("phone", errors.phone ?? null)}
                  />
                </Field>
                <Field id="email" label="Email" error={errors.email}>
                  <Input id="email" name="email" type="email" maxLength={254} autoComplete="off" placeholder="name@email.com" value={input.email} onChange={(e) => set({ email: e.target.value })} {...invalidProps("email", errors.email ?? null)} />
                </Field>
                <Field id="location" name="currentLocation" label="Current location" required={isRequiredField("location")} error={errors.location}>
                  <Input
                    id="location"
                    name="location"
                    maxLength={80}
                    autoComplete="off"
                    placeholder="Pune"
                    value={input.location}
                    onChange={(e) => set({ location: e.target.value })}
                    {...invalidProps("location", errors.location ?? null)}
                  />
                </Field>
                <Field id="years" name="experienceMonths" label="Total experience" required={isRequiredField("experience")} error={errors.experience}>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      id="years"
                      name="years"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="Years"
                      aria-label="Experience in years"
                      className="tabular"
                      value={input.years}
                      onChange={(e) => set({ years: e.target.value })}
                      {...invalidProps("years", errors.experience ?? null)}
                    />
                    <Input
                      name="months"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="Months"
                      aria-label="Experience in months"
                      className="tabular"
                      value={input.months}
                      onChange={(e) => set({ months: e.target.value })}
                    />
                  </div>
                </Field>
                <Field id="notice" name="noticePeriodDays" label="Notice period" required={isRequiredField("notice")} error={errors.notice}>
                  <Select value={input.notice} onValueChange={(notice) => set({ notice })}>
                    <SelectTrigger id="notice" className="w-full" {...invalidProps("notice", errors.notice ?? null)}>
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      {NOTICE_CHOICES.map((days) => (
                        <SelectItem key={days} value={String(days)}>
                          {noticeLabel(days)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id="currentCtc" name="currentCtcPaise" label="Current CTC (₹ a year)" required={isRequiredField("currentCtc")} error={errors.currentCtc}>
                  <Input
                    id="currentCtc"
                    name="currentCtc"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="240000"
                    className="tabular"
                    value={input.currentCtc}
                    onChange={(e) => set({ currentCtc: e.target.value })}
                    {...invalidProps("currentCtc", errors.currentCtc ?? null)}
                  />
                </Field>
                <Field id="expectedCtc" name="expectedCtcPaise" label="Expected CTC (₹ a year)" required={isRequiredField("expectedCtc")} error={errors.expectedCtc}>
                  <Input
                    id="expectedCtc"
                    name="expectedCtc"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="300000"
                    className="tabular"
                    value={input.expectedCtc}
                    onChange={(e) => set({ expectedCtc: e.target.value })}
                    {...invalidProps("expectedCtc", errors.expectedCtc ?? null)}
                  />
                </Field>
                <Field id="education" label="Qualification">
                  <Input id="education" name="education" maxLength={120} autoComplete="off" placeholder="B.Com" value={input.education} onChange={(e) => set({ education: e.target.value })} />
                </Field>
                <Field id="sector" label="Industry">
                  <Input id="sector" name="sector" maxLength={CANDIDATE_SECTOR_MAX} autoComplete="off" placeholder="Retail" value={input.sector} onChange={(e) => set({ sector: e.target.value })} />
                </Field>
                <Field id="currentCompany" label="Current company">
                  <Input id="currentCompany" name="currentCompany" maxLength={120} autoComplete="off" value={input.currentCompany} onChange={(e) => set({ currentCompany: e.target.value })} />
                </Field>
              </div>
              <CustomFieldInputs fields={askedHere} texts={customTexts} errors={errors.askedFields === undefined ? {} : askedErrors} onChange={(id, text) => setCustomTexts((now) => ({ ...now, [id]: text }))} />
              {askedHere.length > 0 && <p className="text-xs text-muted-foreground">You can leave an additional detail blank and still submit the candidate.</p>}
            </>
          )}
          {step === 2 && (
            <>
              <Field id="resume" label="Resume" required={isRequiredField("resume")} error={errors.resume}>
                <Input id="resume" name="resume" type="file" accept={RESUME_ACCEPT} onChange={(event) => setResume(event.target.files?.[0] ?? null)} {...invalidProps("resume", errors.resume ?? null)} />
                <p className="text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB.</p>
                {resume && (
                  <p className="text-xs">
                    Chosen: <span className="font-medium break-all">{resume.name}</span>
                  </p>
                )}
              </Field>
              <div className="grid gap-1">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="consent"
                    className="mt-0.5 size-4 accent-primary"
                    checked={input.consent}
                    onChange={(event) => set({ consent: event.target.checked })}
                    aria-invalid={errors.consent ? true : undefined}
                    aria-describedby={errors.consent ? "consent-error" : undefined}
                  />
                  <span>The candidate has agreed to be represented by our agency.</span>
                </label>
                {errors.consent && (
                  <p id="consent-error" className="text-xs text-danger">
                    {errors.consent}
                  </p>
                )}
              </div>
            </>
          )}
          {step === LAST_SUBMIT_STEP &&
            (refused ? (
              <>
                <div role="alert" className="grid gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                  <p>
                    <span className="font-medium">{refused.submission.name} was saved, but not put forward.</span> {refused.message}
                  </p>
                  <p className="text-xs text-muted-foreground">The candidate is in My submissions, where you can put them forward later.</p>
                  <div>
                    <Button type="button" size="sm" variant="outline" onClick={() => router.push(vendorSubmissionHref(refused.submission.id))}>
                      Open My submissions
                    </Button>
                  </div>
                </div>
                {questions}
              </>
            ) : (
              <ReviewCards
                sections={reviewSections(
                  input,
                  choices,
                  [
                    ...(requirement?.questions ?? []).map((q) => ({ label: q.text, value: answers[q.id] ?? "" })),
                    ...(requirement?.clientFields ?? []).map((f) => ({ label: f.label, value: clientAnswers[f.id] ?? "" })),
                    ...(requirement?.requiredCustomFields ?? []).map((f) => ({ label: f.label, value: typedLabel(f, customTexts) })),
                  ],
                  askedHere.map((f) => ({ label: f.label, value: typedLabel(f, customTexts) })),
                )}
                onEdit={(index) => go(index)}
                missing={reviewMissing(input, context)}
                next={{ text: `${agencyName} reviews the candidate and moves them through the pipeline. You follow every step in My submissions.` }}
              />
            ))}
          <FormErrorNote id="submit-error" />
        </WizardLayout>
      </Form>
      <SubmitConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Submit this candidate?"
        description={
          requirement
            ? `${input.name.trim()} is sent to ${agencyName} for ${requirement.job.title}. You cannot take a submission back.`
            : `${input.name.trim()} is sent to ${agencyName} to place. You cannot take a submission back.`
        }
        confirmLabel="Submit candidate"
        pending={submit.isPending || leaving}
        onConfirm={send}
      />
      <ConfirmDialog
        open={leavingTo !== null}
        onOpenChange={(open) => {
          if (!open) setLeavingTo(null);
        }}
        title="Discard this submission?"
        description="What you entered is lost. The candidate is not sent."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="destructive"
        pending={false}
        onConfirm={() => {
          const href = leavingTo;
          setLeavingTo(null);
          if (href) router.push(href);
        }}
      />
    </>
  );
}

/** What was typed for a custom field, as the review prints it; empty text for none. */
function typedLabel(field: CustomFieldDef, texts: CustomTexts): string {
  return customValueLabel(field, customFieldsBody([field], texts).body?.[field.id] ?? undefined) ?? "";
}

/** The custom inputs as plain text, for the "anything typed" check. */
function typedTexts(texts: CustomTexts): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).map(([id, value]) => [`custom-${id}`, textOf(value) || listOf(value).join(", ")]));
}
