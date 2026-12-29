"use client";

import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { listOf, textOf, type CustomFieldDef, type CustomTexts } from "@/lib/custom-fields";
import { CUSTOM_FIELD_TEXT_MAX, CUSTOM_FIELD_TEXTAREA_MAX } from "@fa/shared";

const NATIVE_SELECT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-danger";

/** The `type` of the plain input of each kind; the rest are text. */
const INPUT_TYPE: Partial<Record<CustomFieldDef["type"], string>> = { DATE: "date", URL: "url", EMAIL: "email", PHONE: "tel" };

/**
 * One input per live custom field of the agency (T-845, F-112), inside the candidate form, and per required-at-submission
 * field in the put-forward dialogs of Applications and the vendor portal (T-2406, D-22406). The text of each input is
 * the parent's state (`texts`); the form turns it into the request with `customFieldsBody`. The API's sentence for a
 * field shows by it through `Field name="customFields.<id>"`; `errors` holds the browser's own (a non-number).
 * `markRequired` marks the fields that a save refuses empty: client, job and vendor forms only (T-2425a).
 */
export function CustomFieldInputs({
  fields,
  texts,
  errors,
  onChange,
  markRequired = false,
}: {
  fields: readonly CustomFieldDef[];
  texts: CustomTexts;
  errors: Record<string, string>;
  onChange: (id: string, text: string | string[]) => void;
  markRequired?: boolean;
}) {
  if (fields.length === 0) return null;
  return (
    <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm leading-none font-medium">Additional details</legend>
      {fields.map((field) => {
        const id = `custom-${field.id}`;
        const value = textOf(texts[field.id]);
        const chosen = listOf(texts[field.id]);
        const required = markRequired && field.required === true;
        const invalid = errors[field.id] ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {};
        // A group of checkboxes takes no `aria-required`; its label carries the mark.
        const state = { ...invalid, ...(required && { "aria-required": true as const }) };
        return (
          <Field key={field.id} id={id} name={`customFields.${field.id}`} label={field.label} required={required} hint={[field.hint, field.requiredAtSubmission ? "Needed before this candidate can be submitted." : null].filter(Boolean).join(" ") || undefined} error={errors[field.id]}>
            {field.type === "MULTISELECT" ? (
              <div id={id} role="group" aria-label={field.label} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2" {...invalid}>
                {[...field.options, ...chosen.filter((c) => !field.options.includes(c))].map((option) => (
                  <label key={option} className="flex min-w-0 items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      name={`${id}-${option}`}
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      checked={chosen.includes(option)}
                      onChange={(e) => onChange(field.id, e.target.checked ? [...chosen, option] : chosen.filter((c) => c !== option))}
                    />
                    <span className="min-w-0 break-words">{option}</span>
                  </label>
                ))}
              </div>
            ) : field.type === "TEXTAREA" ? (
              <Textarea id={id} rows={3} maxLength={CUSTOM_FIELD_TEXTAREA_MAX} value={value} onChange={(e) => onChange(field.id, e.target.value)} {...state} />
            ) : field.type === "SELECT" || field.type === "BOOLEAN" ? (
              <select id={id} value={value} onChange={(e) => onChange(field.id, e.target.value)} className={NATIVE_SELECT} {...state}>
                <option value="">Not set</option>
                {field.type === "BOOLEAN" ? (
                  <>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </>
                ) : (
                  (value !== "" && !field.options.includes(value) ? [value, ...field.options] : field.options).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))
                )}
              </select>
            ) : (
              <Input
                id={id}
                type={INPUT_TYPE[field.type] ?? "text"}
                inputMode={field.type === "NUMBER" ? "decimal" : undefined}
                maxLength={field.type === "NUMBER" || field.type === "DATE" ? undefined : CUSTOM_FIELD_TEXT_MAX}
                value={value}
                autoComplete="off"
                className={field.type === "NUMBER" ? "tabular" : undefined}
                onChange={(e) => onChange(field.id, e.target.value)}
                {...state}
              />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}
