import {
  canSeeRequirementFee,
  CONFIDENTIAL_CLIENT_LABEL,
  isOwner,
  REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT,
  REQUIREMENT_FILLED_RULE_LABEL,
  REQUIREMENT_GENDER_LABEL,
  REQUIREMENT_PRIORITY_LABEL,
  REQUIREMENT_SALARY_BASIS_LABEL,
  REQUIREMENT_STATUS_LABEL,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
  type Role,
} from "@fa/shared";
import type { ReviewSection } from "@/components/patterns/review-cards";
import { customFieldsBody, customValueLabel, missingRequired, textOf, type CustomBody, type CustomFieldDef, type CustomTexts } from "@/lib/custom-fields";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { jdBodyOfText, slabRowsOf, slabsOfRows, type JdText, type SlabRow } from "./jd-fields";
import type { CreateRequirementBody, Requirement, UpdateRequirementBody } from "./queries";

/** Largest openings the API takes (`MAX_OPENINGS` in the requirement DTO). */
export const MAX_OPENINGS = 1000;

/**
 * The steps of the requirement form (T-2374, spec R-6, D-22374). `fields` are the API properties (and the form's own
 * check keys: `reason`, `jdFile`) each step shows; every field of the form sits in exactly one step.
 */
export const REQUIREMENT_WIZARD_STEPS = [
  {
    key: "role",
    label: "Client & role",
    fields: ["clientId", "title", "openings", "location", "status", "reason", "priority", "filledRule", "autoReopen"],
  },
  {
    key: "profile",
    label: "Candidate profile",
    fields: [
      "experienceMinYears",
      "experienceMaxYears",
      "salaryMinPaise",
      "salaryMaxPaise",
      "salaryBasis",
      "qualification",
      "industry",
      "ageMin",
      "ageMax",
      "gender",
      "description",
      "jdFile",
      "customFields",
    ],
  },
  {
    key: "commercials",
    label: "Commercials & sharing",
    fields: ["feePaise", "feePercentBp", "replacementDays", "feeCtcBasis", "paymentTermsDays", "feeSlabs", "showClientName", "publishOnWebsite", "userIds", "vendorIds"],
  },
] as const;

export const LAST_REQUIREMENT_STEP = REQUIREMENT_WIZARD_STEPS.length - 1;

/** The step that shows `name` (an API property or a check key; `feeSlabs.0.flatPaise` is the slabs' step), or `null`. */
export function stepOfField(name: string): number | null {
  const property = name.split(".")[0] ?? name;
  const at = REQUIREMENT_WIZARD_STEPS.findIndex((step) => (step.fields as readonly string[]).includes(property));
  return at < 0 ? null : at;
}

/** The first step holding one of `names` (problem keys, or the `fields` of an `ApiError`), or `null` when none does. */
export function firstStepOf(names: Iterable<string>): number | null {
  const steps = [...names].map(stepOfField).filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/** Only the problems that belong to step `step`. */
export function stepProblems(step: number, problems: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).filter(([name]) => stepOfField(name) === step));
}

/** `problems` with `name` set to `problem`, or without it when `problem` is `null` (a field fixed while typing). */
export function withProblem(problems: Readonly<Record<string, string>>, name: string, problem: string | null): Record<string, string> {
  const rest = Object.fromEntries(Object.entries(problems).filter(([key]) => key !== name));
  return problem === null ? rest : { ...rest, [name]: problem };
}

/** The problem key of an input whose name differs from it (the rupee and percent boxes send converted values). */
const PROBLEM_KEY_OF_INPUT: Readonly<Record<string, string>> = { salaryMin: "salaryMinPaise", salaryMax: "salaryMaxPaise", fee: "feePaise", feePercent: "feePercentBp" };
/** Each range's two ends: "the maximum cannot be below the minimum" sits on the maximum, so editing either end clears it. */
const RANGE_PAIRS: readonly (readonly [string, string])[] = [
  ["experienceMinYears", "experienceMaxYears"],
  ["salaryMinPaise", "salaryMaxPaise"],
  ["ageMin", "ageMax"],
];

/**
 * `problems` without the one on the input named `inputName` (and its range pair) once the person changes it (T-2386c):
 * a corrected value stops showing the old message; Continue or Save checks it again. Unchanged problems keep the same
 * object, so typing in a field with no message does not re-render.
 */
export function withoutEditedProblem(problems: Readonly<Record<string, string>>, inputName: string): Readonly<Record<string, string>> {
  const key = PROBLEM_KEY_OF_INPUT[inputName] ?? inputName;
  const pair = RANGE_PAIRS.find((range) => range.includes(key)) ?? [key];
  if (!pair.some((name) => name in problems)) return problems;
  return Object.fromEntries(Object.entries(problems).filter(([name]) => !pair.includes(name)));
}

/** "Confidential client" is the switch (on = name hidden); the API keeps `showClientName`, its inverse (spec R4). */
export const confidentialOf = (showClientName: boolean) => !showClientName;
export const showClientNameOf = (confidential: boolean) => !confidential;
/** The reopen choice the form starts with: the saved one, or Yes when nothing is saved (a new requirement). */
export const autoReopenOf = (saved: boolean | null | undefined) => saved ?? true;

/** The body the form sends, without `clientId` (the add form puts it in front). */
export type RequirementFields = Omit<CreateRequirementBody, "clientId">;

/** Everything the form holds when it is checked. `text` reads an input by name; the rest are the controlled choices. */
export type RequirementFormInput = {
  /** The requirement being edited (its status now), or `null` when adding. */
  editing: { status: RequirementStatus } | null;
  clientId: string | null;
  text: (name: string) => string;
  status: RequirementStatus;
  priority: RequirementPriority;
  filledRule: RequirementFilledRule;
  autoReopen: boolean;
  gender: RequirementGender;
  salaryBasis: RequirementSalaryBasis;
  confidential: boolean;
  feeCtcBasis: RequirementSalaryBasis | null;
  slabRows: readonly SlabRow[];
  publish: boolean;
  description: string;
  /** A Manager moving it On hold or Closed sends a request with a reason instead (T-1734). */
  requesting: boolean;
  reason: string;
  jdFileProblem: string | null;
  withCommercials: boolean;
  canPublish: boolean;
  /** The live custom fields of jobs and what each input holds (T-2426, D-22407). */
  customFields: readonly CustomFieldDef[];
  customTexts: CustomTexts;
};

/** The problem key of a custom field: the name the API's own sentences use, so both land on the same step and input. */
export const customProblemKey = (id: string) => `customFields.${id}`;

/** The custom fields' own problems by field id, as the inputs take them. */
export function customProblems(problems: Readonly<Record<string, string>>): Record<string, string> {
  const prefix = customProblemKey("");
  return Object.fromEntries(Object.entries(problems).flatMap(([key, text]) => (key.startsWith(prefix) ? [[key.slice(prefix.length), text]] : [])));
}

/** A new requirement sends only the filled custom fields; an edit sends `null` for an emptied one, which clears it. */
function sentCustomFields(body: CustomBody, adding: boolean): CustomBody {
  return adding ? Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null)) : body;
}

/**
 * The whole form checked: a sentence per field that is wrong (keyed as `stepOfField` reads them), or the request
 * body. The body is the one the single-sheet form sent before T-2374; the API checks everything again.
 */
export function readRequirementForm(input: RequirementFormInput): { problems: Record<string, string> } | { fields: RequirementFields } {
  const { text } = input;
  const problems: Record<string, string> = {};
  if (input.editing === null && input.clientId === null) problems.clientId = "Choose a client.";
  const title = text("title").trim();
  if (title === "") problems.title = "Enter the job title.";
  const openings = text("openings").trim();
  if (!/^\d+$/.test(openings) || Number(openings) < 1 || Number(openings) > MAX_OPENINGS) problems.openings = `Enter openings from 1 to ${MAX_OPENINGS}.`;
  if (input.requesting && input.reason.trim() === "") problems.reason = "Give a reason for the request.";
  const feePaise = rupeeInputToPaise(text("fee").trim());
  if (feePaise === undefined) problems.feePaise = "Enter the fee in rupees, like 25000 or 25000.50.";
  const jdText: JdText = {
    experienceMinYears: text("experienceMinYears").trim(),
    experienceMaxYears: text("experienceMaxYears").trim(),
    salaryMinPaise: text("salaryMin").trim(),
    salaryMaxPaise: text("salaryMax").trim(),
    qualification: text("qualification").trim(),
    ageMin: text("ageMin").trim(),
    ageMax: text("ageMax").trim(),
    industry: text("industry").trim(),
    feePercentBp: text("feePercent").trim(),
    replacementDays: text("replacementDays").trim(),
    paymentTermsDays: text("paymentTermsDays").trim(),
  };
  const jd = jdBodyOfText(jdText, input.withCommercials, input.editing === null);
  if ("errors" in jd) Object.assign(problems, jd.errors);
  const slabs = input.withCommercials ? slabsOfRows(input.slabRows) : null;
  if (typeof slabs === "string") problems.feeSlabs = slabs;
  if (input.jdFileProblem) problems.jdFile = input.jdFileProblem;
  const custom = customFieldsBody(input.customFields, input.customTexts);
  for (const [id, sentence] of Object.entries({ ...custom.errors, ...missingRequired(input.customFields, input.customTexts) })) problems[customProblemKey(id)] = sentence;
  if (Object.keys(problems).length > 0 || "errors" in jd || feePaise === undefined || typeof slabs === "string" || !custom.body) return { problems };
  const customFields = sentCustomFields(custom.body, input.editing === null);

  return {
    fields: {
      title,
      openings: Number(openings),
      status: input.requesting && input.editing ? input.editing.status : input.status,
      priority: input.priority,
      filledRule: input.filledRule,
      autoReopen: input.autoReopen,
      location: text("location").trim() || null,
      description: input.description.trim() || null,
      feePaise,
      ...jd.body,
      ...(input.withCommercials && { feeCtcBasis: input.feeCtcBasis, feeSlabs: slabs }),
      gender: input.gender,
      salaryBasis: input.salaryBasis,
      showClientName: showClientNameOf(input.confidential),
      ...(input.canPublish && { publishOnWebsite: input.publish }),
      // Sent even when empty, so the API checks the required ones (T-2425a).
      ...(input.customFields.length > 0 && { customFields }),
    },
  };
}

/**
 * The fields an edit changed, against the requirement the form was filled from (T-2507). The API leaves a field that is
 * not sent as it is, so an edit never writes back an old status, link or count that moved while the form was open. Custom
 * fields are compared one by one (T-2426), so a value whose option was removed since does not refuse an unrelated edit.
 */
export function changedRequirementFields({ customFields, ...fields }: RequirementFields, filledFrom: Requirement): UpdateRequirementBody {
  const saved: Partial<Record<string, unknown>> = {
    ...filledFrom,
    autoReopen: autoReopenOf(filledFrom.autoReopen),
    description: filledFrom.description?.trim() || null,
    feeSlabs: slabsOfRows(slabRowsOf(filledFrom.feeSlabs)),
    publishOnWebsite: filledFrom.publishedOnWebsite,
  };
  const same = (value: unknown, before: unknown) => JSON.stringify(value ?? null) === JSON.stringify(before ?? null);
  const custom = Object.fromEntries(Object.entries(customFields ?? {}).filter(([id, value]) => !same(value, filledFrom.customFields?.[id])));
  // The generated type calls a field with a documented default required; the API takes every field of an edit as optional.
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([name, value]) => !same(value, saved[name]))),
    ...(customFields && { customFields: custom }),
  } as UpdateRequirementBody;
}

/** The helper panel's "Good to know" lines for `role`: the fee rule only for the roles that see fees (D-022). */
export function requirementHints(role: Role): string[] {
  const hints: string[] = [];
  if (canSeeRequirementFee(role)) {
    hints.push(
      isOwner(role)
        ? "The client's fee is the default. A fee for this job alone applies at once when you set it."
        : "The client's fee is the default. A fee for this job alone needs the Owner's approval.",
    );
    hints.push("Recruiters and vendors never see the client fee.");
  }
  hints.push(`A confidential client shows as "${CONFIDENTIAL_CLIENT_LABEL}" to vendors and on the website.`);
  return hints;
}

/**
 * The full-page wizard (T-2386, D-22386, spec PT-7 and PT-8): the three field steps above plus a Review step, which shows
 * every step as a card (`requirementReviewSections`) before Save. Each step's one-line subtitle is its tab's second line.
 */
export const REQUIREMENT_REVIEW_STEP = REQUIREMENT_WIZARD_STEPS.length;

/** The wizard's own pages: add, and edit of requirement `id`. */
export const requirementNewHref = "/requirements/new";
export const requirementEditHref = (id: string) => `/requirements/${encodeURIComponent(id)}/edit`;
/** The list, with requirement `id` open in its detail sheet (`?open=<id>`), where a save or a cancelled edit lands. */
export const requirementListHref = (id?: string) => (id ? `/requirements?open=${encodeURIComponent(id)}` : "/requirements");

export const REQUIREMENT_STEP_SUBTITLE: Record<(typeof REQUIREMENT_WIZARD_STEPS)[number]["key"] | "review", string> = {
  role: "Client, title and openings",
  profile: "Who you are looking for",
  commercials: "Fee and who sees the job",
  review: "Check everything, then save",
};

/** What the review reads besides the form: the client's name and the JD file chosen (adding only). */
export type RequirementReviewInput = RequirementFormInput & {
  clientName: string | null;
  jdFileName: string | null;
  /** The names ticked on the add form's "Send to" part (T-2454); none when editing. */
  sentPeople?: string[];
  sentVendors?: string[];
};

/** Typed rupees in words ("₹25,000"); empty is `null`; text that is not an amount stays as typed (the step check says why). */
export function rupeesText(typed: string): string | null {
  const paise = rupeeInputToPaise(typed.trim());
  if (paise === null) return null;
  return paise === undefined ? typed.trim() : formatPaise(paise);
}

/** A typed from–to pair in words ("2 to 5 years", "From 2 years", "Up to 5 years"), or `null` when both are empty. */
export function typedRange(min: string, max: string, format: (text: string) => string): string | null {
  const from = min.trim();
  const to = max.trim();
  if (from !== "" && to !== "") return from === to ? format(from) : `${format(from)} to ${format(to)}`;
  if (from !== "") return `From ${format(from)}`;
  if (to !== "") return `Up to ${format(to)}`;
  return null;
}

const years = (n: string) => `${n} ${n === "1" ? "year" : "years"}`;
/** Typed years as `yearsRange` words them: "2 to 5 years", "1 year", "From 2 years". */
const yearsTyped = (min: string, max: string) =>
  min.trim() !== "" && max.trim() !== "" && min.trim() !== max.trim() ? `${min.trim()} to ${max.trim()} years` : typedRange(min, max, years);
const yesNo = (value: boolean) => (value ? "Yes" : "No");

/** Names in one line, in the order given; `null` when there are none. */
const namesText = (names: string[]) => (names.length === 0 ? null : names.join(", "));

/** One review row per live custom field, worded as the detail sheet words it; text that does not fit its type stays as typed. */
function customRows(input: Pick<RequirementFormInput, "customFields" | "customTexts">): { label: string; value: string | null }[] {
  return input.customFields.map((field) => {
    const { body } = customFieldsBody([field], input.customTexts);
    const value = body ? customValueLabel(field, body[field.id] ?? undefined) : textOf(input.customTexts[field.id]).trim();
    return { label: field.label, value };
  });
}

/** The long description read back short: its first 160 characters, spaces folded; `null` when empty. */
export function descriptionPreview(description: string): string | null {
  const text = description.trim().replace(/\s+/g, " ");
  if (text === "") return null;
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/**
 * The review step's cards (spec PT-8): one per field step with what the form holds now, in words. Rows follow the same
 * role limits as the form: the commercials only with `withCommercials`, Publish on website only with `canPublish`, the
 * JD file only when adding, the reason only when the status change is a request.
 */
export function requirementReviewSections(input: RequirementReviewInput): ReviewSection[] {
  const { text } = input;
  const statusLabel = REQUIREMENT_STATUS_LABEL[input.status];
  const status =
    input.requesting && input.editing ? `${REQUIREMENT_STATUS_LABEL[input.editing.status]} (asking the Owner for ${statusLabel.toLowerCase()})` : statusLabel;
  const typed = (name: string) => text(name).trim() || null;
  const role: ReviewSection = {
    key: "role",
    title: REQUIREMENT_WIZARD_STEPS[0].label,
    step: 0,
    rows: [
      { label: "Client", value: input.clientName },
      { label: "Job title", value: typed("title") },
      { label: "Openings", value: typed("openings") },
      { label: "Location", value: typed("location") },
      { label: "Status", value: status },
      ...(input.requesting ? [{ label: "Reason", value: input.reason.trim() || null }] : []),
      { label: "Priority", value: REQUIREMENT_PRIORITY_LABEL[input.priority] },
      { label: "When all openings are filled", value: REQUIREMENT_FILLED_RULE_LABEL[input.filledRule] },
      // Step 1 shows the choice even while the filled rule is off (the select is only disabled), so the review reads it too (T-2415).
      { label: "Open it again if a joiner leaves", value: yesNo(input.autoReopen) },
    ],
  };
  const profile: ReviewSection = {
    key: "profile",
    title: REQUIREMENT_WIZARD_STEPS[1].label,
    step: 1,
    rows: [
      { label: "Experience", value: yearsTyped(text("experienceMinYears"), text("experienceMaxYears")) },
      { label: "Salary", value: typedRange(text("salaryMin"), text("salaryMax"), (n) => rupeesText(n) ?? n) },
      { label: "Salary basis", value: REQUIREMENT_SALARY_BASIS_LABEL[input.salaryBasis] },
      { label: "Qualification", value: typed("qualification") },
      { label: "Industry", value: typed("industry") },
      { label: "Age", value: typedRange(text("ageMin"), text("ageMax"), (n) => n) },
      { label: "Gender", value: REQUIREMENT_GENDER_LABEL[input.gender] },
      { label: "Job description", value: descriptionPreview(input.description) },
      ...(input.editing === null ? [{ label: "JD file", value: input.jdFileName }] : []),
      ...customRows(input),
    ],
  };
  const filledSlabs = input.slabRows.filter((row) => row.value.trim() !== "").length;
  const percent = typed("feePercent");
  const terms = typed("paymentTermsDays");
  const commercials: ReviewSection = {
    key: "commercials",
    title: REQUIREMENT_WIZARD_STEPS[2].label,
    step: 2,
    rows: [
      { label: "Fee", value: rupeesText(text("fee")) ?? "The client's fee" },
      ...(input.withCommercials
        ? [
            { label: "Fee (% of CTC)", value: percent === null ? null : `${percent}%` },
            { label: "Replacement days", value: typed("replacementDays") },
            { label: "Fee basis", value: input.feeCtcBasis === null ? REQUIREMENT_FEE_BASIS_SAME_AS_CLIENT : REQUIREMENT_SALARY_BASIS_LABEL[input.feeCtcBasis] },
            { label: "Payment terms", value: terms === null ? null : `${terms} days` },
            { label: "Salary slabs", value: filledSlabs === 0 ? null : `${filledSlabs} ${filledSlabs === 1 ? "slab" : "slabs"}` },
          ]
        : []),
      { label: "Confidential client", value: input.confidential ? "Yes, the name is hidden" : "No, the name is shown" },
      ...(input.canPublish ? [{ label: "Publish on website", value: yesNo(input.publish) }] : []),
      // Only the add form sends it on (T-2454): an edit has no "Send to" part.
      ...(input.editing === null
        ? [
            { label: "Send to people", value: namesText(input.sentPeople ?? []) },
            { label: "Send to vendors", value: namesText(input.sentVendors ?? []) },
          ]
        : []),
    ],
  };
  return [role, profile, commercials];
}

/** What the review says is still missing: each problem as "<step>: <sentence>", in step order. */
export function reviewMissing(problems: Readonly<Record<string, string>>): string[] {
  return REQUIREMENT_WIZARD_STEPS.flatMap((step, index) => Object.values(stepProblems(index, problems)).map((problem) => `${step.label}: ${problem}`));
}

/** The value a done tab shows under its title: the job title, the experience asked for, the client-name choice. */
export function requirementStepValue(index: number, input: Pick<RequirementFormInput, "text" | "confidential">): string | null {
  if (index === 0) return input.text("title").trim() || null;
  if (index === 1) return yearsTyped(input.text("experienceMinYears"), input.text("experienceMaxYears"));
  if (index === 2) return input.confidential ? "Confidential client" : "Client name shown";
  return null;
}
