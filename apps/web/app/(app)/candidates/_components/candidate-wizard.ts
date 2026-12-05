import { CANDIDATE_GENDER_LABEL, CANDIDATE_SOURCE_LABEL, normalizePhone, PHONE_MESSAGE, type CandidateGender, type CandidateSource } from "@fa/shared";
import type { ReviewSection } from "@/components/patterns/review-cards";
import type { CandidateField } from "@/lib/candidate-fields";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { customValueLabel, type CustomBody } from "@/lib/custom-fields";
import { experienceToMonths } from "./format";
import type { CreateCandidateBody, DuplicateParams } from "./queries";

/**
 * The steps of the add-candidate wizard (T-2378, D-22378, spec R-6, PT-7, PT-8) by API property: every property the
 * candidate form sends, plus the resume file, sits in exactly one step. Review holds none.
 */
export const CANDIDATE_WIZARD_STEPS = [
  { key: "candidate", label: "Candidate", title: "Candidate", fields: ["name", "phone", "email", "dateOfBirth", "gender"] },
  {
    key: "profile",
    label: "Profile",
    title: "Profile",
    fields: ["currentCompany", "experienceMonths", "education", "skills", "sector", "currentLocation", "noticePeriodDays", "ownsTwoWheeler", "currentCtcPaise", "expectedCtcPaise", "customFields"],
  },
  { key: "source", label: "Source", title: "Source and resume", fields: ["source", "cvSharedWith", "notes", "resume"] },
  { key: "review", label: "Review", title: "Review and add", fields: [] },
] as const;

export const LAST_CANDIDATE_WIZARD_STEP = CANDIDATE_WIZARD_STEPS.length - 1;

/** Each step's one-line subtitle, the second line of its tab. */
export const CANDIDATE_STEP_SUBTITLE: Record<(typeof CANDIDATE_WIZARD_STEPS)[number]["key"], string> = {
  candidate: "Who they are and how to reach them",
  profile: "Experience, location and pay",
  source: "Where they came from, and the resume",
  review: "Check everything, then add",
};

/** The two-wheeler select: `unknown` is sent as `null`. */
export type TwoWheeler = "unknown" | "yes" | "no";

export const TWO_WHEELER_VALUE: Record<TwoWheeler, boolean | null> = { unknown: null, yes: true, no: false };

export function twoWheelerOf(value: boolean | null | undefined): TwoWheeler {
  return value === true ? "yes" : value === false ? "no" : "unknown";
}

/** What the selects of the candidate form hold. */
export type CandidateChoices = { gender: CandidateGender | "unknown"; source: CandidateSource | "unknown"; twoWheeler: TwoWheeler };

/**
 * The request body of the candidate form, for the add wizard and the edit sheet alike: the text of each input by its
 * name, the selects, and the custom field values (`null` when the agency has no live field, so the key is left out).
 * `null` when the experience or a CTC is not a valid figure (the form shows why). A vendor's candidate (edit only)
 * sends no source (it stays Vendor, T-2056) and carries the remark for the vendor (T-701).
 */
export function candidateBody(
  text: (name: string) => string,
  choices: CandidateChoices,
  custom: CustomBody | null,
  { vendor = false }: { vendor?: boolean } = {},
): CreateCandidateBody | null {
  const experienceMonths = experienceToMonths(text("expYears"), text("expMonths"));
  const currentCtcPaise = rupeeInputToPaise(text("currentCtc"));
  const expectedCtcPaise = rupeeInputToPaise(text("expectedCtc"));
  if (experienceMonths === undefined || currentCtcPaise === undefined || expectedCtcPaise === undefined) return null;
  return {
    name: text("name"),
    phone: text("phone"),
    email: text("email") || null,
    currentCompany: text("currentCompany") || null,
    experienceMonths,
    currentCtcPaise,
    expectedCtcPaise,
    noticePeriodDays: wholeOrNull(text("noticePeriodDays")),
    currentLocation: text("currentLocation") || null,
    education: text("education") || null,
    skills: text("skills") || null,
    dateOfBirth: text("dateOfBirth") || null,
    gender: choices.gender === "unknown" ? null : choices.gender,
    sector: text("sector") || null,
    ...(vendor ? {} : { source: choices.source === "unknown" ? null : choices.source }),
    cvSharedWith: text("cvSharedWith") || null,
    ownsTwoWheeler: TWO_WHEELER_VALUE[choices.twoWheeler],
    notes: text("notes") || null,
    ...(custom === null ? {} : { customFields: custom }),
    ...(vendor ? { vendorRemark: text("vendorRemark") || null } : {}),
  };
}

/** The step that shows the API property `name` (`customFields.<id>` belongs to the step of `customFields`), or `null`. */
export function stepOfField(name: string): number | null {
  const property = name.split(".")[0] ?? name;
  const at = CANDIDATE_WIZARD_STEPS.findIndex((step) => (step.fields as readonly string[]).includes(property));
  return at < 0 ? null : at;
}

/** The first step holding a field the API refused (`fields` of an `ApiError`), or `null`. */
export function firstStepWithFieldError(fields: Readonly<Record<string, readonly string[]>>): number | null {
  const steps = Object.keys(fields)
    .map(stepOfField)
    .filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/**
 * What the step checks read: the text of each input by its name, the browser's own custom field problems by field id
 * (`customFieldsBody`), what is wrong with the chosen resume file (`resumeProblem`) and today in India (`YYYY-MM-DD`).
 */
export type CandidateWizardValues = {
  text: (name: string) => string;
  customErrors: Readonly<Record<string, string>>;
  resumeProblem: string | null;
  today: string;
  /** What is wrong with the candidate status on "Source and resume" (`statusProblems`, T-2442); none when left out. */
  status?: Readonly<Record<string, string>>;
};

/** A first check only, as in the vendor wizard: one `@`, no spaces, a dot in the domain. The API decides. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** True when `email` passes the form's own first check; the duplicates lookup and the step check share it. */
export function isEmailShape(email: string): boolean {
  return EMAIL_SHAPE.test(email);
}

/**
 * The duplicates lookup for what is typed in the phone or email field (T-2395), or `null` when there is nothing the
 * API would take: an empty or half-typed value. A half-typed email used to be sent and answered 400; the form's own
 * checks (`normalizePhone`, `isEmailShape`) decide, and the step check reports what is wrong with the value.
 */
export function duplicateLookup(field: "phone" | "email", value: string): DuplicateParams | null {
  const typed = value.trim();
  if (typed === "") return null;
  if (field === "phone") return normalizePhone(typed) === null ? null : { phone: typed };
  return isEmailShape(typed) ? { email: typed } : null;
}

/** The lookup Continue runs on the first step: the phone, and the email when one is typed. Both passed the step check. */
export function stepDuplicateLookup(text: (name: string) => string): DuplicateParams {
  const email = text("email");
  return { phone: text("phone"), ...(email ? { email } : {}) };
}

/** What the duplicates lookup found taken, by field: the sentence under the field. */
export type DuplicateWarnings = { phone?: string; email?: string };

/** True when the phone or the email belongs to another candidate: the first step does not pass and nothing is sent. */
export function hasDuplicate(warnings: DuplicateWarnings): boolean {
  return Boolean(warnings.phone ?? warnings.email);
}

/** The review's "still missing" lines for a taken phone or email, as "<step>: <sentence>". */
export function duplicateMissing(warnings: DuplicateWarnings): string[] {
  return [warnings.phone, warnings.email].filter((sentence): sentence is string => Boolean(sentence)).map((sentence) => `${CANDIDATE_WIZARD_STEPS[0].label}: ${sentence}`);
}

/** The API's limit on the notice period (`MAX_NOTICE_PERIOD_DAYS`). */
export const MAX_NOTICE_PERIOD_DAYS = 365;

export const CTC_PROBLEM = "Enter the amount in rupees, like 450000 or 450000.50.";
export const EXPERIENCE_PROBLEM = "Enter whole years and months, up to 50 years.";

/**
 * What is wrong on step `step`, by input id (a custom field as `customFields.<id>`): the name and mobile number are the
 * only required fields; everything else is checked only when filled. The API checks all of it again when the candidate
 * is added, and the wizard goes back to the step it refuses.
 */
export function stepProblems(step: number, values: CandidateWizardValues): Record<string, string> {
  const problems: Record<string, string> = {};
  if (step === 0) {
    if (!values.text("name")) problems.name = "Enter the full name.";
    const phone = values.text("phone");
    if (!phone) problems.phone = "Enter the mobile number.";
    else if (normalizePhone(phone) === null) problems.phone = PHONE_MESSAGE;
    const email = values.text("email");
    if (email && !isEmailShape(email)) problems.email = "Enter a valid email address.";
    const born = values.text("dateOfBirth");
    if (born && born > values.today) problems.dateOfBirth = "The date of birth cannot be in the future.";
  }
  if (step === 1) {
    if (experienceToMonths(values.text("expYears"), values.text("expMonths")) === undefined) problems.expYears = EXPERIENCE_PROBLEM;
    if (rupeeInputToPaise(values.text("currentCtc")) === undefined) problems.currentCtc = CTC_PROBLEM;
    if (rupeeInputToPaise(values.text("expectedCtc")) === undefined) problems.expectedCtc = CTC_PROBLEM;
    const notice = values.text("noticePeriodDays");
    if (notice !== "") {
      const days = Number(notice);
      if (!Number.isInteger(days) || days < 0) problems.noticePeriodDays = "Enter the notice period in whole days.";
      else if (days > MAX_NOTICE_PERIOD_DAYS) problems.noticePeriodDays = `The notice period can be at most ${MAX_NOTICE_PERIOD_DAYS} days.`;
    }
    for (const [id, problem] of Object.entries(values.customErrors)) {
      if (problem) problems[`customFields.${id}`] = problem;
    }
  }
  if (step === 2 && values.resumeProblem) problems.resume = values.resumeProblem;
  if (step === 2) Object.assign(problems, values.status ?? {});
  return problems;
}

/**
 * The first field step (before Review) with a problem, and what it is: Add candidate checks every step before it
 * sends, so a jump to Review from the tabs cannot skip a step's checks. `null` when every step passes.
 */
export function firstFailingStep(values: CandidateWizardValues): { step: number; problems: Record<string, string> } | null {
  for (let step = 0; step < LAST_CANDIDATE_WIZARD_STEP; step += 1) {
    const problems = stepProblems(step, values);
    if (Object.keys(problems).length > 0) return { step, problems };
  }
  return null;
}

/** What the review says is still wrong: the step checks of every field step, as "<step>: <sentence>". */
export function candidateReviewMissing(values: CandidateWizardValues): string[] {
  return CANDIDATE_WIZARD_STEPS.slice(0, LAST_CANDIDATE_WIZARD_STEP).flatMap((step, index) => Object.values(stepProblems(index, values)).map((problem) => `${step.label}: ${problem}`));
}

/** "2 years 6 months", "1 year", "6 months", "Fresher" for 0; `null` when not stated. */
export function experienceText(months: number | null | undefined): string | null {
  if (months === null || months === undefined) return null;
  if (months === 0) return "Fresher";
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years > 0 ? `${years} ${years === 1 ? "year" : "years"}` : null, rest > 0 ? `${rest} ${rest === 1 ? "month" : "months"}` : null];
  return parts.filter(Boolean).join(" ");
}

/** The candidate as the review reads it: what the form holds, valid or not (a figure the checks refuse reads as not stated). */
export type CandidateReviewFields = {
  name: string;
  phone: string;
  email: string | null;
  dateOfBirth: string | null;
  gender: CandidateGender | null;
  currentCompany: string | null;
  experienceMonths: number | null;
  education: string | null;
  skills: string | null;
  sector: string | null;
  currentLocation: string | null;
  noticePeriodDays: number | null;
  ownsTwoWheeler: boolean | null;
  currentCtcPaise: number | null;
  expectedCtcPaise: number | null;
  /** One row per live custom field: its label and the value as printed, `null` when empty. */
  custom: readonly { label: string; value: string | null }[];
  source: CandidateSource | null;
  cvSharedWith: string | null;
  notes: string | null;
  resumeName: string | null;
  /** The candidate status rows (`statusReviewRows`, T-2442), at the end of "Source and resume"; none when left out. */
  status?: readonly { label: string; value: string | null }[];
};

/** The review rows of the agency's custom fields from the typed values (`customFieldsBody`'s body; none when it has errors). */
export function customReviewRows(fields: readonly CandidateField[], body: CustomBody | undefined): { label: string; value: string | null }[] {
  return fields.map((field) => {
    const value = body?.[field.id];
    return { label: field.label, value: value === null || value === undefined ? null : customValueLabel(field, value) };
  });
}

/** What the form holds, as the review and the tabs read it. */
export function candidateReviewFields(
  text: (name: string) => string,
  choices: CandidateChoices,
  extra: { custom: CandidateReviewFields["custom"]; resumeName: string | null; status?: CandidateReviewFields["status"] },
): CandidateReviewFields {
  const notice = text("noticePeriodDays");
  const days = notice === "" ? null : Number(notice);
  return {
    name: text("name"),
    phone: text("phone"),
    email: text("email") || null,
    dateOfBirth: text("dateOfBirth") || null,
    gender: choices.gender === "unknown" ? null : choices.gender,
    currentCompany: text("currentCompany") || null,
    experienceMonths: experienceToMonths(text("expYears"), text("expMonths")) ?? null,
    education: text("education") || null,
    skills: text("skills") || null,
    sector: text("sector") || null,
    currentLocation: text("currentLocation") || null,
    noticePeriodDays: days !== null && Number.isInteger(days) ? days : null,
    ownsTwoWheeler: TWO_WHEELER_VALUE[choices.twoWheeler],
    currentCtcPaise: rupeeInputToPaise(text("currentCtc")) ?? null,
    expectedCtcPaise: rupeeInputToPaise(text("expectedCtc")) ?? null,
    custom: extra.custom,
    source: choices.source === "unknown" ? null : choices.source,
    cvSharedWith: text("cvSharedWith") || null,
    notes: text("notes") || null,
    resumeName: extra.resumeName,
    ...(extra.status ? { status: extra.status } : {}),
  };
}

const paiseText = (paise: number | null) => (paise === null ? null : `${formatPaise(paise)} a year`);

/**
 * The review step's cards (spec PT-8): one per field step with what the wizard will send, in words, and an Edit link
 * back to that step. An empty value reads "Not stated" in `ReviewCards`.
 */
export function candidateReviewSections(f: CandidateReviewFields): ReviewSection[] {
  return [
    {
      key: "candidate",
      title: CANDIDATE_WIZARD_STEPS[0].title,
      step: 0,
      rows: [
        { label: "Full name", value: f.name || null },
        { label: "Mobile number", value: f.phone || null },
        { label: "Email", value: f.email },
        { label: "Date of birth", value: f.dateOfBirth === null ? null : formatBusinessDate(f.dateOfBirth) },
        { label: "Gender", value: f.gender === null ? null : CANDIDATE_GENDER_LABEL[f.gender] },
      ],
    },
    {
      key: "profile",
      title: CANDIDATE_WIZARD_STEPS[1].title,
      step: 1,
      rows: [
        { label: "Current company", value: f.currentCompany },
        { label: "Experience", value: experienceText(f.experienceMonths) },
        { label: "Education", value: f.education },
        { label: "Skills", value: f.skills },
        { label: "Sector", value: f.sector },
        { label: "Current location", value: f.currentLocation },
        { label: "Notice period", value: f.noticePeriodDays === null ? null : `${f.noticePeriodDays} days` },
        { label: "Owns a two-wheeler", value: f.ownsTwoWheeler === null ? null : f.ownsTwoWheeler ? "Yes" : "No" },
        { label: "Current CTC", value: paiseText(f.currentCtcPaise) },
        { label: "Expected CTC", value: paiseText(f.expectedCtcPaise) },
        ...f.custom,
      ],
    },
    {
      key: "source",
      title: CANDIDATE_WIZARD_STEPS[2].title,
      step: 2,
      rows: [
        { label: "Source", value: f.source === null ? null : CANDIDATE_SOURCE_LABEL[f.source] },
        { label: "CV shared with", value: f.cvSharedWith },
        { label: "Notes", value: f.notes },
        { label: "Resume", value: f.resumeName },
        ...(f.status ?? []),
      ],
    },
  ];
}

/** The value a done tab shows under its title: the name, the experience and location, the source. */
export function candidateStepValue(index: number, f: Pick<CandidateReviewFields, "name" | "experienceMonths" | "currentLocation" | "source">): string | null {
  if (index === 0) return f.name.trim() || null;
  if (index === 1) return [experienceText(f.experienceMonths), f.currentLocation].filter(Boolean).join(", ") || null;
  if (index === 2) return f.source === null ? null : CANDIDATE_SOURCE_LABEL[f.source];
  return null;
}

/** The add-candidate page. */
export const candidateNewHref = "/candidates/new";

/** The candidate list, with candidate `id` open in its detail sheet when given (`?candidate=<id>`, T-410). */
export function candidateListHref(id?: string): string {
  return id ? `/candidates?candidate=${encodeURIComponent(id)}` : "/candidates";
}
