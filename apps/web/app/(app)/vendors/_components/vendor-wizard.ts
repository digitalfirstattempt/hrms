import { normalizePhone, PHONE_MESSAGE, VENDOR_DRAFT_TEXT_FIELDS, type VendorEditStatus, type VendorPayoutKind, type VendorSpecialty, type VendorType } from "@fa/shared";
import type { VendorDraftData } from "./queries";

/** The steps of the add-vendor wizard (T-874, F-141, D-366) and the checks that run when "Next" is pressed. */
export const VENDOR_WIZARD_STEPS = [
  { key: "agency", label: "Agency", title: "Agency details", fields: ["vendorType", "name", "city", "status", "contactName", "contactPhone", "contactEmail", "gstin", "alternatePhone", "registeredAddress", "baseState", "basePin"] },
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
export type VendorWizardValues = { text: (name: string) => string; payoutKind: string | null };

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
 * What is missing on step `step`, by input name. It stops the vendor going on with an empty required field
 * or a phone that is not an Indian mobile number (the `@fa/shared` rule the API uses, T-1130, D-650); the other
 * formats (email), ranges and the payout rules stay with the API, which checks everything again when the vendor
 * is added (the wizard goes back to the step it refuses).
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
  }
  if (step === 2 && values.payoutKind !== null) {
    if (values.payoutKind === "PERCENT_OF_CTC" && !values.text("payoutPercent")) problems.payoutPercent = "Enter the percentage of CTC.";
    if (values.payoutKind === "FLAT" && !values.text("payoutFlat")) problems.payoutFlat = "Enter the flat amount.";
    if (!values.text("payoutDays")) problems.payoutDays = "Enter the days after joining.";
  }
  return problems;
}
