"use client";

import { CANDIDATE_CV_SHARED_WITH_MAX, CANDIDATE_GENDERS, CANDIDATE_GENDER_LABEL, CANDIDATE_SECTOR_MAX, CANDIDATE_SKILLS_MAX, CANDIDATE_SOURCES, CANDIDATE_SOURCE_LABEL, type CandidateGender, type CandidateSource } from "@fa/shared";
import { Briefcase, ClipboardCheck, FileText, UserPlus, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { HelperPanel } from "@/components/patterns/helper-panel";
import { ReviewCards, type ReviewSection } from "@/components/patterns/review-cards";
import { stillWrong, WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { useCandidateFields } from "@/lib/candidate-fields";
import { todayInIndia } from "@/lib/datetime";
import {
  candidateBody,
  candidateListHref,
  candidateReviewFields,
  candidateReviewMissing,
  candidateReviewSections,
  candidateStepValue,
  CANDIDATE_STEP_SUBTITLE,
  CANDIDATE_WIZARD_STEPS,
  customReviewRows,
  duplicateLookup,
  duplicateMissing,
  firstFailingStep,
  firstStepWithFieldError,
  hasDuplicate,
  LAST_CANDIDATE_WIZARD_STEP,
  MAX_NOTICE_PERIOD_DAYS,
  stepDuplicateLookup,
  stepProblems,
  type CandidateWizardValues,
  type DuplicateWarnings,
  type TwoWheeler,
} from "./candidate-wizard";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { customFieldsBody, type CustomTexts } from "@/lib/custom-fields";
import { duplicateWarning } from "./duplicate-warning";
import { experienceFromResume, experienceToMonths, RESUME_ACCEPT, resumeProblem } from "./format";
import { useCreateSubmission } from "../pipeline/_components/queries";
import { CandidateStatusFields } from "./candidate-status-fields";
import {
  EMPTY_STATUS_CHOICE,
  saveStatus,
  statusDoneMessage,
  statusFailedMessage,
  statusNextText,
  statusProblems,
  statusReviewRows,
  wizardMissingFields,
  type StatusChoice,
  type StatusProgress,
} from "./candidate-status";
import { bookingDetails } from "../pipeline/_components/interested-flow";
import { useCheckDuplicates, useCreateCandidate, useLogCandidateContact, useParseResume, useUploadResume, type Candidate } from "./queries";

const STEP_ICON = { candidate: UserRound, profile: Briefcase, source: FileText, review: ClipboardCheck } as const;

const CUSTOM_PREFIX = "customFields.";

/** `problems` with the one under `key` dropped. */
function without(problems: Record<string, string>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).filter(([name]) => name !== key));
}

/**
 * Add candidate as a full-page wizard on `WizardLayout` (T-2378, D-22378, spec R-6, PT-7, PT-8): Candidate, Profile,
 * Source and resume, then Review. Every step's inputs stay mounted (`hidden` when not current), so one form holds the
 * whole candidate and the request body is the one the sheet sent (`candidateBody`). Continue checks the step; on the
 * first step it also asks the API whether the mobile number or email is taken and stays there when one is (T-2395).
 * An error under a field goes as soon as its value is valid. Add candidate checks every step, sends once, then
 * uploads the resume. `onDirty` tells the page that typed text would be
 * lost; `onBack` takes the back link and the breadcrumb link so the page can ask first.
 *
 * `canPutForward` (a recruiting role, T-2442, D-22442) adds the candidate status to "Source and resume": Interested picks
 * the requirement there and, after the candidate is saved, logs the Interested contact and creates the submission;
 * Not interested logs that contact. A refused status step never loses the candidate: the wizard stays with the API's
 * sentence inline, and Try again redoes only what is left.
 */
export function CandidateWizardForm({
  breadcrumb,
  onCancel,
  onBack,
  onDirty,
  onSaved,
  canPutForward = false,
}: {
  /** The steps before "Add candidate", from `pageCrumbs`. */
  breadcrumb: readonly { label: string; href: string }[];
  onCancel: () => void;
  onBack?: (href: string) => void;
  onDirty?: (dirty: boolean) => void;
  onSaved: (candidate: Candidate) => void;
  /** Whether the person may put a candidate forward (`mayAddToRequirement`): shows the candidate status. */
  canPutForward?: boolean;
}) {
  const create = useCreateCandidate();
  const logContact = useLogCandidateContact();
  const createSubmission = useCreateSubmission();
  const upload = useUploadResume();
  const parse = useParseResume();
  const checkDuplicates = useCheckDuplicates();
  const fields = useCandidateFields().data?.items;
  const live = fields ?? [];

  const [gender, setGender] = useState<CandidateGender | "unknown">("unknown");
  const [source, setSource] = useState<CandidateSource | "unknown">("unknown");
  const [twoWheeler, setTwoWheeler] = useState<TwoWheeler>("unknown");
  const [resume, setResume] = useState<File | null>(null);
  const [parsedNote, setParsedNote] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<DuplicateWarnings>({});
  // Set while Continue waits for the duplicates lookup, so a second press does not ask twice.
  const checking = useRef(false);
  const [texts, setTexts] = useState<CustomTexts>({});
  // The candidate status (T-2442) and, once the candidate is saved, what is left of the status step.
  const [statusChoice, setStatusChoice] = useState<StatusChoice>(EMPTY_STATUS_CHOICE);
  const [savedCandidate, setSavedCandidate] = useState<Candidate | null>(null);
  const [statusProgress, setStatusProgress] = useState<StatusProgress>({ logged: null });
  const [statusError, setStatusError] = useState<string | null>(null);
  const [resumeSent, setResumeSent] = useState(false);
  const [tried, setTried] = useState(false);

  const [step, setStep] = useState(0);
  // The furthest step opened: the tabs open any step up to it, and the steps before it show as done.
  const [reached, setReached] = useState(0);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [review, setReview] = useState<{ sections: ReviewSection[]; missing: string[] } | null>(null);
  // The tabs' chosen-value lines, refreshed whenever a step is left.
  const [values, setValues] = useState<(string | null)[]>(() => CANDIDATE_WIZARD_STEPS.map(() => null));
  // Set once the candidate is saved: the button stays disabled until the page has left, so a second click cannot post twice.
  const [leaving, setLeaving] = useState(false);
  // Set before the request and cleared only when it fails (T-2386c): a second click that lands before the re-render
  // that disables the button finds it set and does nothing.
  const submitting = useRef(false);
  const pending = create.isPending || upload.isPending || logContact.isPending || createSubmission.isPending || leaving;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const touch = () => onDirty?.(true);
  /** Any edit: the form is dirty, and an error on screen goes once its field is valid (T-2395). */
  const onEdit = (event: React.FormEvent<HTMLFormElement>) => {
    touch();
    if (Object.keys(problems).length === 0) return;
    const now = stepProblems(step, read(event.currentTarget).checks);
    setProblems((shown) => stillWrong(shown, now));
  };

  // A step change moves focus to its heading so a screen reader announces it; a refused step puts it on the first bad input.
  const moved = useRef(false);
  const [refusals, setRefusals] = useState(0);
  const refusalHandled = useRef(0);
  useEffect(() => {
    if (moved.current && refusalHandled.current === refusals) headingRef.current?.focus();
    moved.current = true;
  }, [step, refusals]);
  // Only a refusal moves the focus: an error that clears while the person types must not pull it to another field (T-2395).
  useEffect(() => {
    if (refusals === refusalHandled.current) return;
    refusalHandled.current = refusals;
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])];
    invalid.find((el) => !el.closest("[hidden]"))?.focus();
  }, [refusals]);

  /** What the form holds now: a reader for the text of an input by name, and what the checks read. */
  const read = (form: HTMLFormElement, choice: StatusChoice = statusChoice) => {
    const data = new FormData(form);
    const text = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const custom = customFieldsBody(live, texts);
    const missing = choice.requirement ? wizardMissingFields(text, resume?.name ?? null, choice.requirement.requiredFields ?? []) : [];
    // An interview needs the details every client form carries (T-2540); a figure the step checks refuse counts as empty.
    const details = bookingDetails(
      { email: text("email"), education: text("education"), experienceMonths: experienceToMonths(text("expYears"), text("expMonths")) ?? null, dateOfBirth: text("dateOfBirth") },
      missing,
      choice.interviewDay !== "",
    );
    const status = canPutForward ? statusProblems(choice, missing, details) : {};
    const checks: CandidateWizardValues = { text, customErrors: custom.errors ?? {}, resumeProblem: resume ? resumeProblem(resume) : null, today: todayInIndia(), status };
    return { text, custom, checks };
  };

  const goTo = (next: number) => {
    setProblems({});
    if (formRef.current) {
      const { text, custom, checks } = read(formRef.current);
      const reviewFields = candidateReviewFields(
        text,
        { gender, source, twoWheeler },
        { custom: customReviewRows(live, custom.body), resumeName: resume?.name ?? null, ...(canPutForward ? { status: statusReviewRows(statusChoice) } : {}) },
      );
      setValues(CANDIDATE_WIZARD_STEPS.map((_, index) => candidateStepValue(index, reviewFields)));
      // The review reads the form as it is now; Edit on a card goes back to that step.
      if (next === LAST_CANDIDATE_WIZARD_STEP) setReview({ sections: candidateReviewSections(reviewFields), missing: candidateReviewMissing(checks) });
    }
    setStep(next);
    setReached((r) => Math.max(r, next));
  };

  /** Asks the API whether the phone or email is taken when the field loses focus; a failed check just shows no warning. */
  const onCheck = (field: "phone" | "email", value: string) => {
    const typed = value.trim();
    // Skip an empty or half-typed value; the API would answer 400 and the step check reports the real problem.
    const query = duplicateLookup(field, typed);
    if (query === null) return;
    checkDuplicates.mutate(query, {
      onSuccess: (check) => setWarnings((w) => ({ ...w, [field]: duplicateWarning(check, field, typed, undefined) ?? undefined })),
      onError: () => setWarnings((w) => ({ ...w, [field]: undefined })),
    });
  };

  /** A change to the candidate status: the form is dirty, and an error on screen goes once it no longer applies. */
  const onStatusChange = (next: Partial<StatusChoice>) => {
    const choice = { ...statusChoice, ...next };
    setStatusChoice(choice);
    touch();
    if (formRef.current) {
      const now = stepProblems(step, read(formRef.current, choice).checks);
      setProblems((shown) => stillWrong(shown, now));
    }
  };

  /**
   * After the candidate is saved (or on Try again): the resume once, then the status contact and submission. The page
   * leaves only when all of it is in; a refused status step keeps the wizard open with the API's sentence.
   */
  const finish = async (saved: Candidate) => {
    let current = saved;
    let resumeFailed = false;
    if (resume && !resumeSent) {
      // The record is saved before the file goes up, so a failed upload never loses the candidate.
      try {
        const uploaded = await upload.mutateAsync({ id: saved.id, file: resume });
        current = { ...saved, resume: uploaded };
      } catch (e) {
        resumeFailed = true;
        toast.error(`${saved.name} added, but the resume was not uploaded: ${errorMessage(e)} Open the candidate to add it again.`);
      }
      setResumeSent(true);
    }
    const result = canPutForward
      ? await saveStatus({ logContact: logContact.mutateAsync, createSubmission: createSubmission.mutateAsync }, saved.id, statusChoice, statusProgress)
      : ({ ok: true, submission: null } as const);
    if (!result.ok) {
      submitting.current = false;
      setStatusProgress(result.progress);
      setStatusError(statusFailedMessage(saved.name, statusChoice, result.message));
      return;
    }
    setLeaving(true);
    if (!resumeFailed) toast.success(statusDoneMessage(saved.name, statusChoice, result.submission));
    onSaved(current);
  };

  /** Fills the empty name, phone, email, date of birth, education, skills, experience and gender from the resume; what is typed is never overwritten. */
  const fillFromResume = (file: File) => {
    setParsedNote(null);
    parse.mutate(file, {
      onSuccess: (parsed) => {
        if (!parsed.textFound) {
          setParsedNote("No text could be read from this file. Fill the form by hand.");
          return;
        }
        const input = (id: string) => {
          const found = formRef.current?.querySelector(`#${id}`);
          return found instanceof HTMLInputElement ? found : null;
        };
        const filled: string[] = [];
        const fill = (id: string, value: string | null, label: string) => {
          const target = input(id);
          if (value && target && target.value.trim() === "") {
            target.value = value;
            filled.push(label);
          }
        };
        fill("name", parsed.name, "name");
        fill("phone", parsed.phone, "mobile number");
        fill("email", parsed.email, "email");
        fill("dateOfBirth", parsed.dateOfBirth, "date of birth");
        fill("education", parsed.education, "education");
        fill("skills", parsed.skills, "skills");
        const years = input("expYears");
        const months = input("expMonths");
        if (years && months) {
          const experience = experienceFromResume(parsed.experienceMonths, years.value, months.value);
          if (experience) {
            years.value = experience.years;
            months.value = experience.months;
            filled.push("experience");
          }
        }
        if (parsed.gender && gender === "unknown") {
          setGender(parsed.gender);
          filled.push("gender");
        }
        setParsedNote(filled.length > 0 ? `Filled from the resume: ${filled.join(", ")}. Check them on the review step before you add.` : "Nothing new to fill from this resume.");
      },
      onError: () => setParsedNote("The resume could not be read. Fill the form by hand."),
    });
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || submitting.current) return;
    const { text, custom, checks } = read(event.currentTarget);
    // Enter or Continue on a step before the last: check the step, then move on; nothing is sent yet.
    if (step < LAST_CANDIDATE_WIZARD_STEP) {
      const found = stepProblems(step, checks);
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setRefusals((n) => n + 1);
        return;
      }
      if (step > 0) {
        goTo(step + 1);
        return;
      }
      // The first step passes only when the mobile number and email are free (T-2395): the add would answer 409.
      if (checking.current) return;
      checking.current = true;
      const phone = text("phone");
      const email = text("email");
      checkDuplicates
        .mutateAsync(stepDuplicateLookup(text))
        .then(
          (check): DuplicateWarnings => ({
            phone: duplicateWarning(check, "phone", phone, undefined) ?? undefined,
            email: email ? (duplicateWarning(check, "email", email, undefined) ?? undefined) : undefined,
          }),
          // A lookup that fails does not hold the person up; the API checks again when the candidate is added.
          (): DuplicateWarnings => ({}),
        )
        .then((taken) => {
          checking.current = false;
          setWarnings(taken);
          if (hasDuplicate(taken)) setRefusals((n) => n + 1);
          else goTo(1);
        });
      return;
    }
    // Add candidate checks every step first: the tabs open Review without Continue's checks.
    setTried(true);
    const failing = firstFailingStep(checks);
    // Saved already (the status step was refused): Try again redoes only the resume and status steps that are left.
    if (savedCandidate) {
      if (failing) {
        setProblems(failing.problems);
        setStep(failing.step);
        setRefusals((n) => n + 1);
        return;
      }
      setStatusError(null);
      submitting.current = true;
      void finish(savedCandidate);
      return;
    }
    // A taken mobile number or email (the tabs can open Review past it) goes back to the step that shows it.
    if (!failing && hasDuplicate(warnings)) {
      setStep(0);
      setRefusals((n) => n + 1);
      return;
    }
    const body = failing ? null : candidateBody(text, { gender, source, twoWheeler }, live.length > 0 ? (custom.body ?? {}) : null);
    if (failing || body === null) {
      if (failing) {
        setProblems(failing.problems);
        setStep(failing.step);
        setRefusals((n) => n + 1);
      }
      return;
    }
    const onSuccess = (saved: Candidate) => {
      // The candidate is in: nothing typed is lost by leaving now, and Try again never adds them twice.
      setSavedCandidate(saved);
      onDirty?.(false);
      void finish(saved);
    };
    // The API checks everything again; a refused field sends the wizard back to the step that shows it.
    const onError = (error: Error) => {
      submitting.current = false;
      const refused = error instanceof ApiError ? firstStepWithFieldError(error.fields) : null;
      if (refused !== null) {
        setStep(refused);
        setRefusals((n) => n + 1);
      }
    };
    submitting.current = true;
    create.mutate(body, { onSuccess, onError });
  };

  const problem = (id: string) => problems[id] ?? null;
  const customErrors = Object.fromEntries(
    Object.entries(problems)
      .filter(([key]) => key.startsWith(CUSTOM_PREFIX))
      .map(([key, value]) => [key.slice(CUSTOM_PREFIX.length), value]),
  );
  const section = "grid grid-cols-[minmax(0,1fr)] gap-4";
  const pair = "grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2";
  const group = "text-overline text-muted-foreground uppercase";
  const steps: WizardStep[] = CANDIDATE_WIZARD_STEPS.map((s, index) => ({
    key: s.key,
    label: s.title,
    subtitle: CANDIDATE_STEP_SUBTITLE[s.key],
    icon: STEP_ICON[s.key],
    value: values[index] ?? null,
  }));
  const isDone = (index: number) => index < reached && index !== step && index < LAST_CANDIDATE_WIZARD_STEP;
  const listHref = candidateListHref();

  return (
    <Form ref={formRef} error={create.error} noValidate onInput={onEdit} onSubmit={onSubmit}>
      <WizardLayout
        breadcrumb={[...breadcrumb, { label: "Add candidate" }]}
        title="Add candidate"
        subtitle="Someone you may put forward for a requirement. Only the name and mobile number are required."
        back={{ label: "Back to candidates", href: listHref }}
        onBack={onBack}
        steps={steps}
        current={step}
        done={isDone}
        onSelect={goTo}
        reachable={(index) => index <= reached}
        headingRef={headingRef}
        progressId="candidate-wizard-progress"
        onCancel={onCancel}
        onPrevious={() => goTo(step - 1)}
        continueLabel={step === LAST_CANDIDATE_WIZARD_STEP - 1 ? "Continue to review" : "Continue"}
        finalLabel={savedCandidate ? "Try again" : "Add candidate"}
        pending={pending}
        panel={
          <HelperPanel
            icon={UserPlus}
            title="A new candidate"
            line="A person in your candidate database, ready to add to a requirement."
            steps={steps}
            current={step}
            done={isDone}
            tips={[
              "Only the name and mobile number are required. You can fill in the rest later.",
              "The mobile number and email are checked against the candidates already in the system when you leave the field.",
              "A PDF or DOCX resume on step 3 fills the fields you left empty.",
            ]}
          />
        }
      >
        <section hidden={step !== 0} className={section}>
          <Field id="name" label="Full name" required error={problem("name")}>
            <Input id="name" name="name" required maxLength={120} placeholder="Deepa" autoComplete="off" />
          </Field>
          <p className={group}>Contact</p>
          <div className={pair}>
            <Field id="phone" label="Mobile number" required error={problem("phone") ?? warnings.phone}>
              <Input
                id="phone"
                name="phone"
                type="tel"
                required
                maxLength={20}
                placeholder="98765 43210"
                autoComplete="off"
                className="font-mono"
                onChange={() => setWarnings((w) => ({ ...w, phone: undefined }))}
                onBlur={(e) => onCheck("phone", e.target.value)}
              />
            </Field>
            <Field id="email" label="Email" error={problem("email") ?? warnings.email}>
              <Input
                id="email"
                name="email"
                type="email"
                maxLength={254}
                placeholder="deepa@example.com"
                autoComplete="off"
                onChange={() => setWarnings((w) => ({ ...w, email: undefined }))}
                onBlur={(e) => onCheck("email", e.target.value)}
              />
            </Field>
          </div>
          <p className={group}>About them</p>
          <div className={pair}>
            <Field id="dateOfBirth" label="Date of birth" error={problem("dateOfBirth")}>
              <Input id="dateOfBirth" name="dateOfBirth" type="date" max={todayInIndia()} className="tabular" />
            </Field>
            <Field id="gender" label="Gender">
              <Select
                value={gender}
                onValueChange={(v) => {
                  touch();
                  setGender(CANDIDATE_GENDERS.find((g) => g === v) ?? "unknown");
                }}
              >
                <SelectTrigger id="gender" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unknown">Not known</SelectItem>
                  {CANDIDATE_GENDERS.map((g) => (
                    <SelectItem key={g} value={g}>
                      {CANDIDATE_GENDER_LABEL[g]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </section>

        <section hidden={step !== 1} className={section}>
          <p className={group}>Work</p>
          <Field id="currentCompany" label="Current company">
            <Input id="currentCompany" name="currentCompany" maxLength={120} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
          </Field>
          <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
            <legend className="mb-2 text-sm leading-none font-medium">Experience</legend>
            <div className={pair}>
              <Field id="expYears" name="experienceMonths" label="Years" error={problem("expYears")}>
                <Input id="expYears" name="expYears" type="number" min={0} max={50} step={1} placeholder="2" className="tabular" />
              </Field>
              <Field id="expMonths" label="Months">
                <Input id="expMonths" name="expMonths" type="number" min={0} max={11} step={1} placeholder="6" className="tabular" />
              </Field>
            </div>
          </fieldset>
          <div className={pair}>
            <Field id="education" label="Education">
              <Input id="education" name="education" maxLength={120} placeholder="B.Com" autoComplete="off" />
            </Field>
            <Field id="sector" label="Sector">
              <Input id="sector" name="sector" maxLength={CANDIDATE_SECTOR_MAX} placeholder="Retail" autoComplete="off" />
            </Field>
          </div>
          <Field id="skills" label="Skills">
            <Input id="skills" name="skills" maxLength={CANDIDATE_SKILLS_MAX} placeholder="Tally, GST filing, Excel" autoComplete="off" />
          </Field>
          <p className={group}>Location and availability</p>
          <div className={pair}>
            <Field id="currentLocation" label="Current location">
              <Input id="currentLocation" name="currentLocation" maxLength={80} placeholder="Pune" />
            </Field>
            <Field id="noticePeriodDays" label="Notice period (days)" error={problem("noticePeriodDays")}>
              <Input id="noticePeriodDays" name="noticePeriodDays" type="number" min={0} max={MAX_NOTICE_PERIOD_DAYS} step={1} placeholder="30" className="tabular" />
            </Field>
          </div>
          <div className={pair}>
            <Field id="twoWheeler" name="ownsTwoWheeler" label="Owns a two-wheeler">
              <Select
                value={twoWheeler}
                onValueChange={(v) => {
                  touch();
                  setTwoWheeler(v === "yes" || v === "no" ? v : "unknown");
                }}
              >
                <SelectTrigger id="twoWheeler" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unknown">Not known</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className={group}>Pay</p>
          <div className={pair}>
            <Field id="currentCtc" name="currentCtcPaise" label="Current CTC (₹ a year)" error={problem("currentCtc")}>
              <Input id="currentCtc" name="currentCtc" inputMode="decimal" placeholder="450000" autoComplete="off" className="tabular" />
            </Field>
            <Field id="expectedCtc" name="expectedCtcPaise" label="Expected CTC (₹ a year)" error={problem("expectedCtc")}>
              <Input id="expectedCtc" name="expectedCtc" inputMode="decimal" placeholder="550000" autoComplete="off" className="tabular" />
            </Field>
          </div>
          <CustomFieldInputs
            fields={live}
            texts={texts}
            errors={customErrors}
            onChange={(id, text) => {
              touch();
              setTexts((t) => ({ ...t, [id]: text }));
              setProblems((found) => without(found, `${CUSTOM_PREFIX}${id}`));
            }}
          />
        </section>

        <section hidden={step !== 2} className={section}>
          <div className={pair}>
            <Field id="source" label="Source">
              <Select
                value={source}
                onValueChange={(v) => {
                  touch();
                  setSource(CANDIDATE_SOURCES.find((s) => s === v) ?? "unknown");
                }}
              >
                <SelectTrigger id="source" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unknown">Not recorded</SelectItem>
                  {CANDIDATE_SOURCES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {CANDIDATE_SOURCE_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="cvSharedWith" label="CV shared with">
              <Input id="cvSharedWith" name="cvSharedWith" maxLength={CANDIDATE_CV_SHARED_WITH_MAX} placeholder="Leave empty if not shared" autoComplete="off" />
            </Field>
          </div>
          <Field id="notes" label="Notes">
            <Textarea id="notes" name="notes" maxLength={5000} rows={4} placeholder="What they are looking for, when to call" />
          </Field>
          {canPutForward && <CandidateStatusFields value={statusChoice} onChange={onStatusChange} problems={problems} showErrors={tried} />}
          <Field id="resume" label="Resume" error={problem("resume")}>
            <Input
              id="resume"
              type="file"
              accept={RESUME_ACCEPT}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                const wrong = file ? resumeProblem(file) : null;
                touch();
                setResume(file);
                if (file && !wrong) fillFromResume(file);
                else setParsedNote(null);
                setProblems((found) => (wrong ? { ...found, resume: wrong } : without(found, "resume")));
              }}
              {...invalidProps("resume", problem("resume"))}
            />
            <p className="text-xs text-muted-foreground">PDF, DOC or DOCX, up to 2 MB. A PDF or DOCX also fills the fields you left empty on steps 1 and 2.</p>
            {parse.isPending && <p className="text-xs text-muted-foreground">Reading the resume…</p>}
            {parsedNote && (
              <p role="status" className="text-xs text-muted-foreground">
                {parsedNote}
              </p>
            )}
          </Field>
        </section>

        <section hidden={step !== LAST_CANDIDATE_WIZARD_STEP} className={section}>
          {review && (
            <ReviewCards
              sections={review.sections}
              missing={[...review.missing, ...duplicateMissing(warnings)]}
              onEdit={goTo}
              next={{ text: statusNextText(canPutForward ? statusChoice : EMPTY_STATUS_CHOICE), time: "Ready as soon as it is added." }}
            />
          )}
          <FormErrorNote />
          {statusError && savedCandidate && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
              <ErrorNote>{statusError}</ErrorNote>
              <div>
                <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => onSaved(savedCandidate)}>
                  Open the candidate
                </Button>
              </div>
            </div>
          )}
        </section>
      </WizardLayout>
    </Form>
  );
}
