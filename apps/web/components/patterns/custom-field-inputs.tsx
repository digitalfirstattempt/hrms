"use client";

import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import type { CustomFieldDef, CustomTexts } from "@/lib/custom-fields";

const NATIVE_SELECT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-danger";

/**
 * One input per live custom field of the agency (T-845, F-112), inside the candidate form, and per required-at-submission
 * field in the put-forward dialogs of Applications and the vendor portal (T-2406, D-22406). The text of each input is
 * the parent's state (`texts`); the form turns it into the request with `customFieldsBody`. The API's sentence for a
 * field shows by it through `Field name="customFields.<id>"`; `errors` holds the browser's own (a non-number).
 */
export function CustomFieldInputs({
  fields,
  texts,
  errors,
  onChange,
}: {
  fields: readonly CustomFieldDef[];
  texts: CustomTexts;
  errors: Record<string, string>;
  onChange: (id: string, text: string) => void;
}) {
  if (fields.length === 0) return null;
  return (
    <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm leading-none font-medium">Additional details</legend>
      {fields.map((field) => {
        const id = `custom-${field.id}`;
        const value = texts[field.id] ?? "";
        const invalid = errors[field.id] ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {};
        return (
          <Field key={field.id} id={id} name={`customFields.${field.id}`} label={field.label} hint={[field.hint, field.requiredAtSubmission ? "Needed before this candidate can be submitted." : null].filter(Boolean).join(" ") || undefined} error={errors[field.id]}>
            {field.type === "SELECT" || field.type === "BOOLEAN" ? (
              <select id={id} value={value} onChange={(e) => onChange(field.id, e.target.value)} className={NATIVE_SELECT} {...invalid}>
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
                type={field.type === "DATE" ? "date" : "text"}
                inputMode={field.type === "NUMBER" ? "decimal" : undefined}
                maxLength={field.type === "TEXT" ? 500 : undefined}
                value={value}
                autoComplete="off"
                className={field.type === "NUMBER" ? "tabular" : undefined}
                onChange={(e) => onChange(field.id, e.target.value)}
                {...invalid}
              />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}
