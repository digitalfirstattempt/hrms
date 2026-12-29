import type { VendorSubmissionGateField } from "@fa/shared";
import type { ReviewSection } from "@/components/patterns/review-cards";
import { contactFieldProblems } from "@/lib/contact-fields";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { resumeProblem } from "@/lib/resume-file";
import { experienceToMonths, formatExperienceMonths, noticeLabel } from "./format";
import type { SubmitCandidateBody } from "./queries";

/**
 * The four steps of "Submit candidate" (T-2375, D-22375, spec PT-7): the job, the candidate, the resume with the
 * consent, then the review. `fields` are the API properties a step shows, so a refusal opens the right step.
 */
export const SUBMIT_WIZARD_STEPS = [
  { key: "job", label: "Select job", subtitle: "Which job it is for", fields: ["requirementId", "clientFieldAnswers"] },
  {
    key: "candidate",
    label: "Candidate details",
    subtitle: "Who you are sending",
    fields: ["name", "phone", "email", "currentLocation", "experienceMonths", "noticePeriodDays", "currentCtcPaise", "expectedCtcPaise", "education", "sector", "currentCompany", "customFields"],
  },
  { key: "resume", label: "Upload resume", subtitle: "Their CV and consent", fields: ["consent"] },
  { key: "review", label: "Review & submit", subtitle: "Check everything, then submit", fields: [] },
] as const;

export const LAST_SUBMIT_STEP = SUBMIT_WIZARD_STEPS.length - 1;

/** What the vendor typed, as text: the wizard keeps it across steps and turns it into the body only when it sends. */
export type SubmitInput = {
  name: string;
  phone: string;
  email: string;
  location: string;
  years: string;
  months: string;
  currentCtc: string;
  expectedCtc: string;
  /** The chosen notice period in days, as the select's text; "" = not chosen. */
  notice: string;
  /** Optional profile (T-2502): qualification, industry and current company. */
  education: string;
  sector: string;
  currentCompany: string;
  consent: boolean;
};

export const BLANK_SUBMIT_INPUT: SubmitInput = {
  name: "",
  phone: "",
  email: "",
  location: "",
  years: "",
  months: "",
  currentCtc: "",
  expectedCtc: "",
  notice: "",
  education: "",
  sector: "",
  currentCompany: "",
  consent: false,
};

/**
 * What the checks read beside the typed text: the chosen file, the first mandatory question left blank, the first of
 * the client's own questions with a missing or wrong answer (T-2457a) and the first of the agency's required fields
 * that is blank or wrong (T-2507), and the first of the agency's own questions with a wrong answer (T-2511; a blank one is fine); sentences.
 */
export type SubmitContext = { resume: File | null; questionProblem: string | null; clientProblem: string | null; customProblem: string | null; askedProblem: string | null };

export type SubmitErrors = Partial<Record<"name" | "phone" | "email" | "location" | "experience" | "currentCtc" | "expectedCtc" | "notice" | "resume" | "consent" | "questions" | "clientFields" | "customFields" | "askedFields", string>>;

/**
 * The wizard check that asks for each field of the API's put-forward gate (T-2396; `VENDOR_SUBMISSION_GATE_FIELDS` in
 * `@fa/shared`, the list `gateProblem` refuses on). A vendor cannot edit a saved candidate, so a gate field left blank
 * here would end as "saved, but not put forward" with nothing the vendor can do. A new gate field fails the typecheck
 * here until the wizard asks for it; the spec holds a blank form against every one.
 */
export const GATE_FIELD_ERROR: Record<VendorSubmissionGateField, keyof SubmitErrors> = {
  resume: "resume",
  experienceMonths: "experience",
  currentLocation: "location",
  currentCtcPaise: "currentCtc",
  expectedCtcPaise: "expectedCtc",
  noticePeriodDays: "notice",
};

/** The fields marked with a star: the candidate's name and mobile, the consent, and every gate field. */
export const REQUIRED_SUBMIT_FIELDS: readonly (keyof SubmitErrors)[] = ["name", "phone", "consent", ...Object.values(GATE_FIELD_ERROR)];

export function isRequiredField(field: keyof SubmitErrors): boolean {
  return REQUIRED_SUBMIT_FIELDS.includes(field);
}

/**
 * What is wrong on step `index`, by field: the rules and sentences of the one-page form it replaces (T-701), plus the
 * expected CTC, which the put-forward gate needs (T-2396). The job stays optional (T-708, D-090); a chosen job's
 * mandatory questions, its client's own required ones (T-2457a) and the agency's required fields (T-2507) must be answered. The API checks all of it again.
 */
export function validateStep(index: number, input: SubmitInput, context: SubmitContext): SubmitErrors {
  const errors: SubmitErrors = {};
  if (index === 0 && context.questionProblem) errors.questions = context.questionProblem;
  if (index === 0 && context.clientProblem) errors.clientFields = context.clientProblem;
  if (index === 0 && context.customProblem) errors.customFields = context.customProblem;
  if (index === 1) {
    if (input.name.trim() === "") errors.name = "Enter the full name.";
    // The shared phone and email rules the API checks (T-2441b); the email may stay empty.
    const contact = contactFieldProblems({ phone: input.phone.trim(), email: input.email.trim() });
    if (input.phone.trim() === "") errors.phone = "Enter the mobile number.";
    else if (contact.phone) errors.phone = contact.phone;
    if (contact.email) errors.email = contact.email;
    if (input.location.trim() === "") errors.location = "Enter the current location.";
    const experienceMonths = experienceToMonths(input.years, input.months);
    if (experienceMonths === null) errors.experience = "Enter the total experience (0 for a fresher).";
    else if (experienceMonths === undefined) errors.experience = "Enter whole years and months, up to 50 years.";
    const currentCtcPaise = rupeeInputToPaise(input.currentCtc.trim());
    if (currentCtcPaise === null) errors.currentCtc = "Enter the current CTC in rupees a year.";
    else if (currentCtcPaise === undefined) errors.currentCtc = "Enter the amount in rupees, like 240000.";
    const expectedCtcPaise = rupeeInputToPaise(input.expectedCtc.trim());
    if (expectedCtcPaise === null) errors.expectedCtc = "Enter the expected CTC in rupees a year.";
    else if (expectedCtcPaise === undefined) errors.expectedCtc = "Enter the amount in rupees, like 300000.";
    if (input.notice === "") errors.notice = "Choose the notice period.";
    if (context.askedProblem) errors.askedFields = context.askedProblem;
  }
  if (index === 2) {
    const problem = context.resume ? resumeProblem(context.resume) : "Choose the resume.";
    if (problem) errors.resume = problem;
    if (!input.consent) errors.consent = "Confirm that the candidate agreed to be represented by your agency.";
  }
  return errors;
}

/** The first step before the review with a problem, and what it is; `null` when every step passes. */
export function firstFailingStep(input: SubmitInput, context: SubmitContext): { step: number; errors: SubmitErrors } | null {
  for (let step = 0; step < LAST_SUBMIT_STEP; step += 1) {
    const errors = validateStep(step, input, context);
    if (Object.keys(errors).length > 0) return { step, errors };
  }
  return null;
}

/**
 * Where Continue on `step` leads (T-2396): the first step up to and including it with a problem, with what is wrong,
 * else the next step. A job chosen by a link (`?job=<id>`) opens the candidate step, so Select job is checked here
 * too: its mandatory questions are asked for before the vendor goes on, not only at Submit.
 */
export function continueFrom(step: number, input: SubmitInput, context: SubmitContext): { step: number; errors: SubmitErrors } {
  for (let at = 0; at <= step && at < LAST_SUBMIT_STEP; at += 1) {
    const errors = validateStep(at, input, context);
    if (Object.keys(errors).length > 0) return { step: at, errors };
  }
  return { step: step + 1, errors: {} };
}

/** Whether the tab of step `index` shows as done while `current` is open: it is behind and still passes its checks. */
export function stepDone(index: number, current: number, input: SubmitInput, context: SubmitContext): boolean {
  return index < current && Object.keys(validateStep(index, input, context)).length === 0;
}

/** What the review says is still missing, as "<step>: <sentence>". */
export function reviewMissing(input: SubmitInput, context: SubmitContext): string[] {
  return SUBMIT_WIZARD_STEPS.slice(0, LAST_SUBMIT_STEP).flatMap((step, index) => Object.values(validateStep(index, input, context)).map((problem) => `${step.label}: ${problem}`));
}

/**
 * The body of `POST /vendor-portal/submissions`: the same keys and values the one-page form sent, plus the optional
 * profile (T-2502, blank = null); the vendor, owner and stage are never in it. `null` while a candidate field does not pass its check.
 */
export function submitBody(input: SubmitInput): SubmitCandidateBody | null {
  if (Object.keys(validateStep(1, input, { resume: null, questionProblem: null, clientProblem: null, customProblem: null, askedProblem: null })).length > 0 || !input.consent) return null;
  const experienceMonths = experienceToMonths(input.years, input.months);
  const currentCtcPaise = rupeeInputToPaise(input.currentCtc.trim());
  const expectedCtcPaise = rupeeInputToPaise(input.expectedCtc.trim());
  if (experienceMonths == null || currentCtcPaise == null || expectedCtcPaise == null) return null;
  return {
    name: input.name.trim(),
    phone: input.phone.trim(),
    email: input.email.trim() || null,
    currentLocation: input.location.trim(),
    experienceMonths,
    currentCtcPaise,
    expectedCtcPaise,
    noticePeriodDays: Number(input.notice),
    education: input.education.trim() || null,
    sector: input.sector.trim() || null,
    currentCompany: input.currentCompany.trim() || null,
    consent: true,
  };
}

/** The step that shows the API property `name` (a refusal's `fields` key), or `null` for one no step owns. */
export function stepOfField(name: string): number | null {
  const property = name.split(".")[0] ?? name;
  const at = SUBMIT_WIZARD_STEPS.findIndex((step) => (step.fields as readonly string[]).includes(property));
  return at < 0 ? null : at;
}

/** The first step holding a field the API refused, or `null`. */
export function firstStepWithFieldError(fields: Readonly<Record<string, readonly string[]>>): number | null {
  const steps = Object.keys(fields)
    .map(stepOfField)
    .filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/** What a job-less submission is called in the tabs and the review. */
export const NO_JOB_TEXT = "No specific requirement";

/** What the tabs and the review print of the choices that are not text: the job's label and the file's name. */
export type SubmitChoices = { jobLabel: string | null; resumeName: string | null };

/** The value a done tab shows under its title: the job, the candidate's name, the file. */
export function stepValue(index: number, input: SubmitInput, choices: SubmitChoices): string | null {
  if (index === 0) return choices.jobLabel ?? NO_JOB_TEXT;
  if (index === 1) return input.name.trim() || null;
  if (index === 2) return choices.resumeName;
  return null;
}

/** A typed rupee amount as money, or the text itself while it is not a valid amount; `null` when empty. */
function moneyText(typed: string): string | null {
  const paise = rupeeInputToPaise(typed.trim());
  if (paise === null) return null;
  return paise === undefined ? typed.trim() : formatPaise(paise);
}

/**
 * The review step's cards (spec PT-8): one per step with what will be sent, in words. `answers` are the chosen job's
 * questions with what was typed and `details` the agency's own questions on the candidate step (T-2511). An empty value reads "Not stated" in `ReviewCards`.
 */
export function reviewSections(input: SubmitInput, choices: SubmitChoices, answers: readonly { label: string; value: string }[] = [], details: readonly { label: string; value: string }[] = []): ReviewSection[] {
  const months = experienceToMonths(input.years, input.months);
  return [
    {
      key: "job",
      title: SUBMIT_WIZARD_STEPS[0].label,
      step: 0,
      rows: [{ label: "Job", value: choices.jobLabel ?? NO_JOB_TEXT }, ...answers.map((answer) => ({ label: answer.label, value: answer.value.trim() || null }))],
    },
    {
      key: "candidate",
      title: SUBMIT_WIZARD_STEPS[1].label,
      step: 1,
      rows: [
        { label: "Full name", value: input.name.trim() || null },
        { label: "Mobile", value: input.phone.trim() || null },
        { label: "Email", value: input.email.trim() || null },
        { label: "Current location", value: input.location.trim() || null },
        { label: "Total experience", value: months == null ? null : formatExperienceMonths(months) },
        { label: "Notice period", value: input.notice === "" ? null : noticeLabel(Number(input.notice)) },
        { label: "Current CTC (a year)", value: moneyText(input.currentCtc) },
        { label: "Expected CTC (a year)", value: moneyText(input.expectedCtc) },
        { label: "Qualification", value: input.education.trim() || null },
        { label: "Industry", value: input.sector.trim() || null },
        { label: "Current company", value: input.currentCompany.trim() || null },
        ...details.map((detail) => ({ label: detail.label, value: detail.value.trim() || null })),
      ],
    },
    {
      key: "resume",
      title: SUBMIT_WIZARD_STEPS[2].label,
      step: 2,
      rows: [
        { label: "Resume", value: choices.resumeName },
        { label: "Consent", value: input.consent ? "The candidate agreed to be represented by your agency" : null },
      ],
    },
  ];
}

/** Whether leaving now throws something away: any typed text, a ticked consent, a chosen file or an answer. A job alone (a link chose it) does not count. */
export function isDirty(input: SubmitInput, resume: File | null, answers: Readonly<Record<string, string>>): boolean {
  const { consent, ...text } = input;
  return consent || resume !== null || Object.values(text).some((value) => value.trim() !== "") || Object.values(answers).some((value) => value.trim() !== "");
}
