import { requiredFieldMessage } from "@fa/shared";
import { formatBusinessDate } from "@/lib/datetime";
import type { components } from "@/lib/api/schema";

/**
 * The part of a custom field definition the inputs and the request body need (T-2406): the staff list
 * (`CandidateFieldResponse`) and the vendor portal's required fields (`PortalRequiredCustomField`) both fit it.
 */
export type CustomFieldDef = Pick<components["schemas"]["CandidateFieldResponse"], "id" | "label" | "type" | "options" | "hint"> & {
  requiredAtSubmission?: boolean;
  required?: boolean;
};

/** The values of a candidate, as the API sends them: field id to value. */
export type CustomValues = components["schemas"]["CandidateResponse"]["customFields"];

/**
 * What each custom input holds while the form is open: field id to the typed text ("yes" or "no" for a yes or no field),
 * or the list of ticked options for a several-choices field.
 */
export type CustomTexts = Record<string, string | string[]>;

/** The typed text of a field; a list (only a several-choices field holds one) reads as empty text. */
export function textOf(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/** The ticked options of a field; text (only the other kinds hold it) reads as none. */
export function listOf(value: string | string[] | undefined): string[] {
  return Array.isArray(value) ? value : [];
}

/** What the API takes: field id to value, `null` clears. */
export type CustomBody = NonNullable<components["schemas"]["CreateCandidateDto"]["customFields"]>;

/** The text each input starts with: the stored value of every live field, empty when there is none. */
export function customTexts(fields: readonly CustomFieldDef[], values: CustomValues | undefined): CustomTexts {
  const texts: CustomTexts = {};
  for (const field of fields) {
    const value = values?.[field.id];
    texts[field.id] =
      value === undefined ? (field.type === "MULTISELECT" ? [] : "") : Array.isArray(value) ? [...value] : typeof value === "boolean" ? (value ? "yes" : "no") : String(value);
  }
  return texts;
}

/**
 * The request value of every live field from the typed texts: empty clears (`null`), a number must be a number, a yes or
 * no field reads `yes` / `no`, a several-choices field sends its list (an empty list clears). A text that is not a number is the only thing the browser checks; the API checks the rest
 * (length, date, listed option) and its sentences show by the field.
 */
export function customFieldsBody(
  fields: readonly CustomFieldDef[],
  texts: CustomTexts,
): { body: CustomBody; errors?: undefined } | { body?: undefined; errors: Record<string, string> } {
  const body: CustomBody = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (field.type === "MULTISELECT") {
      const chosen = listOf(texts[field.id]);
      body[field.id] = chosen.length > 0 ? chosen : null;
      continue;
    }
    const text = textOf(texts[field.id]).trim();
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

/**
 * The required fields a client, job or vendor form leaves empty, by field id with the API's own sentence (T-2425a,
 * D-22425a). `texts` holds every input, a stored value included. Candidate forms do not enforce `required`.
 */
export function missingRequired(fields: readonly CustomFieldDef[], texts: CustomTexts): Record<string, string> {
  const empty = fields.filter((field) => field.required && listOf(texts[field.id]).length === 0 && textOf(texts[field.id]).trim() === "");
  return Object.fromEntries(empty.map((field) => [field.id, requiredFieldMessage(field.label)]));
}

/**
 * The answers of an application form (T-2511, D-22511): `customFieldsBody` without the blank ones, since an applicant or
 * vendor may leave any of them empty. No body when a text is not a number.
 */
export function customAnswersBody(
  fields: readonly CustomFieldDef[],
  texts: CustomTexts,
): { body: CustomBody; errors?: undefined } | { body?: undefined; errors: Record<string, string> } {
  const { body, errors } = customFieldsBody(fields, texts);
  if (!body) return { errors };
  return { body: Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null)) };
}

/**
 * The part of an edit's body that differs from the stored values (T-2425): an unchanged value is left out, so one whose
 * option the Owner removed since never blocks the save (D-22407).
 */
export function changedCustomBody(body: CustomBody, stored: CustomValues | undefined): CustomBody {
  return Object.fromEntries(Object.entries(body).filter(([id, value]) => JSON.stringify(value) !== JSON.stringify(stored?.[id] ?? null)));
}

/** The review rows of the agency's custom fields from the typed values (`customFieldsBody`'s body; none when it has errors). */
export function customReviewRows(fields: readonly CustomFieldDef[], body: CustomBody | undefined): { label: string; value: string | null }[] {
  return fields.map((field) => {
    const value = body?.[field.id];
    return { label: field.label, value: value === null || value === undefined ? null : customValueLabel(field, value) };
  });
}

/** A field asked on an application form as an input definition: the API sends no hint there (T-2511). */
export function askedFieldDef(field: components["schemas"]["ApplicationFieldResponse"]): CustomFieldDef {
  return { ...field, hint: null };
}

/** One stored value as a detail sheet prints it, or `null` for none. */
export function customValueLabel(field: CustomFieldDef, value: CustomValues[string] | undefined): string | null {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : null;
  if (field.type === "BOOLEAN") return value ? "Yes" : "No";
  if (field.type === "DATE" && typeof value === "string") return formatBusinessDate(value);
  return String(value);
}
