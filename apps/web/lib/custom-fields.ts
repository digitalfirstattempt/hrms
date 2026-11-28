import { formatBusinessDate } from "@/lib/datetime";
import type { components } from "@/lib/api/schema";

/**
 * The part of a custom field definition the inputs and the request body need (T-2406): the staff list
 * (`CandidateFieldResponse`) and the vendor portal's required fields (`PortalRequiredCustomField`) both fit it.
 */
export type CustomFieldDef = Pick<components["schemas"]["CandidateFieldResponse"], "id" | "label" | "type" | "options" | "hint"> & {
  requiredAtSubmission?: boolean;
};

/** The values of a candidate, as the API sends them: field id to value. */
export type CustomValues = components["schemas"]["CandidateResponse"]["customFields"];

/** What each custom input holds while the form is open: field id to the typed text ("yes" or "no" for a yes or no field). */
export type CustomTexts = Record<string, string>;

/** What the API takes: field id to value, `null` clears. */
export type CustomBody = NonNullable<components["schemas"]["CreateCandidateDto"]["customFields"]>;

/** The text each input starts with: the stored value of every live field, empty when there is none. */
export function customTexts(fields: readonly CustomFieldDef[], values: CustomValues | undefined): CustomTexts {
  const texts: CustomTexts = {};
  for (const field of fields) {
    const value = values?.[field.id];
    texts[field.id] = value === undefined ? "" : typeof value === "boolean" ? (value ? "yes" : "no") : String(value);
  }
  return texts;
}

/**
 * The request value of every live field from the typed texts: empty clears (`null`), a number must be a number, a yes or
 * no field reads `yes` / `no`. A text that is not a number is the only thing the browser checks; the API checks the rest
 * (length, date, listed option) and its sentences show by the field.
 */
export function customFieldsBody(
  fields: readonly CustomFieldDef[],
  texts: CustomTexts,
): { body: CustomBody; errors?: undefined } | { body?: undefined; errors: Record<string, string> } {
  const body: CustomBody = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const text = (texts[field.id] ?? "").trim();
    if (text === "") {
      body[field.id] = null;
    } else if (field.type === "NUMBER") {
      const number = Number(text);
      if (Number.isFinite(number)) body[field.id] = number;
      else errors[field.id] = `Enter a number for ${field.label}.`;
    } else if (field.type === "BOOLEAN") {
      body[field.id] = text === "yes";
    } else {
      body[field.id] = text;
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { body };
}

/** One stored value as the candidate sheet prints it, or `null` for none. */
export function customValueLabel(field: CustomFieldDef, value: CustomValues[string] | undefined): string | null {
  if (value === undefined) return null;
  if (field.type === "BOOLEAN") return value ? "Yes" : "No";
  if (field.type === "DATE" && typeof value === "string") return formatBusinessDate(value);
  return String(value);
}
