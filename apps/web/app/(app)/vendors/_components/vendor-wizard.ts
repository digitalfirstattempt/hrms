import {
  EMAIL_MESSAGE,
  gstinProblem,
  isEmail,
  isPin,
  MAX_REPLACEMENT_DAYS,
  MAX_VENDOR_CAP,
  MAX_VENDOR_SOURCING_CAPACITY,
  normalizePhone,
  PHONE_MESSAGE,
  PIN_MESSAGE,
  VENDOR_DRAFT_TEXT_FIELDS,
  VENDOR_SPECIALTY_LABEL,
  VENDOR_STATUS_LABEL,
  VENDOR_TYPE_LABEL,
  type VendorEditStatus,
  type VendorPayoutKind,
  type VendorSpecialty,
  type VendorType,
} from "@fa/shared";
import type { ReviewSection } from "@/components/patterns/review-cards";
import { customValueLabel, type CustomBody, type CustomFieldDef } from "@/lib/custom-fields";
import type { VendorDraftData } from "./queries";

/** The steps of the add-vendor wizard (T-874, F-141, D-366) and the checks that run when "Next" is pressed. */
export const VENDOR_WIZARD_STEPS = [
  { key: "agency", label: "Agency", title: "Agency details", fields: ["vendorType", "name", "city", "status", "contactName", "contactPhone", "contactEmail", "gstin", "alternatePhone", "registeredAddress", "baseState", "basePin", "customFields"] },
  { key: "sourcing", label: "Sourcing", title: "Specialization and geography", fields: ["specialties", "preferredCities", "sourcingCapacity", "workingLocations"] },
  {
    key: "terms",
    label: "Terms",
    title: "Limits and payout",
    fields: ["maxActiveJobs", "maxOpenPerJob", "payoutKind", "payoutBasisPoints", "payoutFlatPaise", "payoutDays", "payoutTerms", "replacementDays"],
  },
  { key: "review", label: "Review", title: "Review and add", fields: ["ownerId"] },
] as const;

export const LAST_VENDOR_WIZARD_STEP = VENDOR_WIZARD_STEPS.length - 1;

/** What the checks read: the text of each input by its name, and the chosen payout kind (`null` = no terms). */
export type VendorWizardValues = {
  text: (name: string) => string;
  payoutKind: string | null;
  /** The browser's own custom field problems by field id (`customAnswersBody`, T-2427). */
  customErrors?: Readonly<Record<string, string>>;
};

/** A custom field's name in `problems` and in the API's `fields`: `customFields.<id>`. */
export const CUSTOM_PREFIX = "customFields.";

/** The step that shows the API property `name`, or `null` for a name no step owns. */
export function stepOfField(name: string): number | null {
  // A list item's property (`workingLocations.0.city`) belongs to the step of the list.
  const property = name.split(".")[0] ?? name;
  const at = VENDOR_WIZARD_STEPS.findIndex((step) => (step.fields as readonly string[]).includes(property));
  return at < 0 ? null : at;
}

/**
 * What the wizard keeps in a draft: the typed text of the inputs a draft holds (empty ones left out), the choices, and
 * the base state and working city pairs (T-1960; an empty state and empty rows left out).
 */
export function draftDataFrom(
  text: (name: string) => string,
  choices: { vendorType: VendorType; status: VendorEditStatus; payoutKind: VendorPayoutKind | null; specialties: VendorSpecialty[] },
  location: { baseState: string; locations: readonly { city: string; state: string }[] } = { baseState: "", locations: [] },
): VendorDraftData {
  const typed = Object.fromEntries(VENDOR_DRAFT_TEXT_FIELDS.map((name) => [name, text(name)]).filter(([, value]) => value !== ""));
  const workingLocations = location.locations.filter((r) => r.city.trim() || r.state).map((r) => ({ city: r.city.trim(), state: r.state }));
  return {
    ...typed,
    ...choices,
    ...(location.baseState ? { baseState: location.baseState } : {}),
    ...(workingLocations.length > 0 ? { workingLocations } : {}),
  };
}

/** The first step holding a field the API refused (`fields` of an `ApiError`), or `null`. */
export function firstStepWithFieldError(fields: Readonly<Record<string, readonly string[]>>): number | null {
  const steps = Object.keys(fields)
    .map(stepOfField)
    .filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/**
 * The problem with a typed whole number that must be from `min` to `max`, with the API's sentences, or `null` when it is
 * empty (cleared) or fine.
 */
function wholeProblem(typed: string, range: { min: number; max: number }, sentences: { whole: string; below: string; above: string }): string | null {
  if (typed === "") return null;
  const n = Number(typed);
  if (!Number.isInteger(n)) return sentences.whole;
  if (n < range.min) return sentences.below;
  if (n > range.max) return sentences.above;
  return null;
}

/**
 * What is wrong on step `step`, by input name (T-2386c: every format the API checks on these fields, with the same
 * `@fa/shared` rules and the same sentences): an empty required field, a phone or alternate mobile that is not an
 * Indian mobile number (T-1130, D-650), an email, GSTIN or PIN in the wrong shape, a sourcing capacity, job limit or
 * replacement period out of range, and the chosen payout kind's missing amount. The API checks everything again when
 * the vendor is added (the wizard goes back to the step it refuses).
 */
export function stepProblems(step: number, values: VendorWizardValues): Record<string, string> {
  const problems: Record<string, string> = {};
  if (step === 0) {
    if (!values.text("name")) problems.name = "Enter the agency name.";
    if (!values.text("city")) problems.city = "Enter the city.";
    if (!values.text("contactName")) problems.contactName = "Enter the contact person.";
    const phone = values.text("contactPhone");
    if (!phone) problems.contactPhone = "Enter the phone number.";
    else if (normalizePhone(phone) === null) problems.contactPhone = PHONE_MESSAGE;
    const email = values.text("contactEmail");
    if (email && !isEmail(email)) problems.contactEmail = EMAIL_MESSAGE;
    // The shared GSTIN rule (T-2441): shape, GST state code and check character, after upper-casing like the API.
    const gstin = values.text("gstin");
    const gstinIssue = gstin ? gstinProblem(gstin) : null;
    if (gstinIssue) problems.gstin = gstinIssue;
    const alternate = values.text("alternatePhone");
    if (alternate && normalizePhone(alternate) === null) problems.alternatePhone = PHONE_MESSAGE;
    const pin = values.text("basePin");
    if (pin && !isPin(pin)) problems.basePin = PIN_MESSAGE;
    for (const [id, problem] of Object.entries(values.customErrors ?? {})) problems[`${CUSTOM_PREFIX}${id}`] = problem;
  }
  if (step === 1) {
    const capacity = wholeProblem(values.text("sourcingCapacity"), { min: 1, max: MAX_VENDOR_SOURCING_CAPACITY }, {
      whole: "Enter the sourcing capacity as a whole number.",
      below: "The sourcing capacity must be at least 1.",
      above: `The sourcing capacity can be at most ${MAX_VENDOR_SOURCING_CAPACITY}.`,
    });
    if (capacity) problems.sourcingCapacity = capacity;
  }
  if (step === 2) {
    const limit = (name: "maxActiveJobs" | "maxOpenPerJob", noun: string) => {
      const problem = wholeProblem(values.text(name), { min: 1, max: MAX_VENDOR_CAP }, {
        whole: `Enter the ${noun} as a whole number.`,
        below: `The ${noun} must be at least 1.`,
        above: `The ${noun} can be at most ${MAX_VENDOR_CAP}.`,
      });
      if (problem) problems[name] = problem;
    };
    limit("maxActiveJobs", "active-job limit");
    limit("maxOpenPerJob", "open-submission limit");
    const replacement = wholeProblem(values.text("replacementDays"), { min: 0, max: MAX_REPLACEMENT_DAYS }, {
      whole: "Enter the replacement period in whole days.",
      below: "The replacement period cannot be negative.",
      above: `The replacement period can be at most ${MAX_REPLACEMENT_DAYS} days.`,
    });
    if (replacement) problems.replacementDays = replacement;
  }
  if (step === 2 && values.payoutKind !== null) {
    if (values.payoutKind === "PERCENT_OF_CTC" && !values.text("payoutPercent")) problems.payoutPercent = "Enter the percentage of CTC.";
    if (values.payoutKind === "FLAT" && !values.text("payoutFlat")) problems.payoutFlat = "Enter the flat amount.";
    if (!values.text("payoutDays")) problems.payoutDays = "Enter the days after joining.";
  }
  return problems;
}

/**
 * The first field step (before Review) with something missing, and what it is: the add checks every step before it sends,
 * so a jump to Review from the tabs cannot skip a step's checks. `null` when every step passes.
 */
export function firstFailingStep(values: VendorWizardValues): { step: number; problems: Record<string, string> } | null {
  for (let step = 0; step < LAST_VENDOR_WIZARD_STEP; step += 1) {
    const problems = stepProblems(step, values);
    if (Object.keys(problems).length > 0) return { step, problems };
  }
  return null;
}

/** Each step's one-line subtitle, the second line of its tab in the full-page wizard (T-2386, D-22386, spec PT-7). */
export const VENDOR_STEP_SUBTITLE: Record<(typeof VENDOR_WIZARD_STEPS)[number]["key"], string> = {
  agency: "Who the vendor is",
  sourcing: "What and where it hires",
  terms: "Caps and how it is paid",
  review: "Check everything, then add",
};

/** The vendor as the review reads it: the body the form sends, plus the type and status chosen. */
export type VendorReviewFields = {
  vendorType: VendorType;
  status: VendorEditStatus;
  name: string;
  city: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  gstin: string | null;
  alternatePhone: string | null;
  registeredAddress: string | null;
  baseState?: string | null;
  basePin: string | null;
  specialties: readonly VendorSpecialty[];
  preferredCities: readonly string[];
  sourcingCapacity: number | null;
  workingLocations: readonly { city: string; state: string }[];
  maxActiveJobs: number | null;
  maxOpenPerJob: number | null;
  payout: string | null;
  payoutTerms: string | null;
  replacementDays: number | null;
  /** The agency's custom fields as printed, one row per live field, `null` when empty (T-2427). */
  custom?: readonly { label: string; value: string | null }[];
};

/** The review rows of the agency's custom fields from the values the form sends (none for the ones left empty). */
export function vendorCustomRows(fields: readonly CustomFieldDef[], body: CustomBody | undefined): { label: string; value: string | null }[] {
  return fields.map((field) => ({ label: field.label, value: customValueLabel(field, body?.[field.id] ?? undefined) }));
}

const countText = (n: number | null, unit = "") => (n === null ? null : `${n}${unit}`);

/**
 * The review step's cards (spec PT-8): one per field step with what the wizard will send, in words, and an Edit link back
 * to that step. An empty value reads "Not stated" in `ReviewCards`.
 */
export function vendorReviewSections(f: VendorReviewFields): ReviewSection[] {
  const contact = [f.contactName, f.contactPhone].filter((part) => part !== "").join(", ");
  return [
    {
      key: "agency",
      title: VENDOR_WIZARD_STEPS[0].title,
      step: 0,
      rows: [
        { label: "Vendor type", value: VENDOR_TYPE_LABEL[f.vendorType] },
        { label: f.vendorType === "FREELANCER" ? "Name" : "Agency name", value: f.name || null },
        { label: "City", value: f.city || null },
        { label: "Status", value: VENDOR_STATUS_LABEL[f.status] },
        { label: "Contact", value: contact || null },
        { label: "Email", value: f.contactEmail },
        { label: "GSTIN", value: f.gstin },
        { label: "Alternate phone", value: f.alternatePhone },
        { label: "Registered address", value: f.registeredAddress },
        { label: "Base state", value: f.baseState ?? null },
        { label: "PIN code", value: f.basePin },
        ...(f.custom ?? []),
      ],
    },
    {
      key: "sourcing",
      title: VENDOR_WIZARD_STEPS[1].title,
      step: 1,
      rows: [
        { label: "Specialties", value: f.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ") || null },
        { label: "Hiring cities", value: f.preferredCities.join(", ") || null },
        { label: "Sourcing capacity", value: countText(f.sourcingCapacity, " a month") },
        { label: "Working locations", value: f.workingLocations.map((l) => [l.city, l.state].filter(Boolean).join(", ")).join("; ") || null },
      ],
    },
    {
      key: "terms",
      title: VENDOR_WIZARD_STEPS[2].title,
      step: 2,
      rows: [
        { label: "Most active jobs", value: f.maxActiveJobs === null ? "No limit" : String(f.maxActiveJobs) },
        { label: "Most open per job", value: f.maxOpenPerJob === null ? "No limit" : String(f.maxOpenPerJob) },
        { label: "Payout", value: f.payout ?? "No payout terms" },
        { label: "Payout note", value: f.payoutTerms },
        { label: "Replacement period", value: f.replacementDays === null ? null : `${f.replacementDays} days after joining` },
      ],
    },
  ];
}

/** What the review says is still missing: the step checks of every field step, as "<step>: <sentence>". */
export function vendorReviewMissing(values: VendorWizardValues): string[] {
  return VENDOR_WIZARD_STEPS.slice(0, LAST_VENDOR_WIZARD_STEP).flatMap((step, index) => Object.values(stepProblems(index, values)).map((problem) => `${step.label}: ${problem}`));
}

/** The value a done tab shows under its title: the agency name, the specialties, the payout. */
export function vendorStepValue(index: number, f: Pick<VendorReviewFields, "name" | "specialties" | "payout">): string | null {
  if (index === 0) return f.name.trim() || null;
  if (index === 1) return f.specialties.length === 0 ? null : f.specialties.map((s) => VENDOR_SPECIALTY_LABEL[s]).join(", ");
  if (index === 2) return f.payout ?? "No payout terms";
  return null;
}

/** Where `/vendors/new` sends the user back to: the onboarding tracker when it started there, else the vendor list. */
export function vendorReturnHref(from: string | null, vendorId?: string): string {
  const base = from === "onboarding" ? "/vendors/onboarding" : "/vendors";
  return vendorId ? `${base}?open=${encodeURIComponent(vendorId)}` : base;
}

/** The add-vendor page, resuming draft `draftId` when given, with where it came from. */
export function vendorNewHref(draftId?: string | null, from?: "onboarding"): string {
  const query = new URLSearchParams();
  if (draftId) query.set("draft", draftId);
  if (from) query.set("from", from);
  const text = query.toString();
  return text ? `/vendors/new?${text}` : "/vendors/new";
}
