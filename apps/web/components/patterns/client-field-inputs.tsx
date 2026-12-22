"use client";

import { CLIENT_CUSTOM_FIELD_ANSWER_MAX, type ClientCustomFieldRule } from "@fa/shared";
import { Field, invalidProps } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * The picked requirement's client's own submission fields (T-2457, D-22457): one input per field, by type (text, number,
 * date, a choice), required ones marked. Add to pipeline, the add-candidate wizard's Interested part and
 * the vendor portal's put-forward (T-2457a) share it. Nothing
 * renders when the client has no fields.
 */
export function ClientFieldInputs({
  idPrefix,
  fields,
  answers,
  errors,
  onChange,
}: {
  idPrefix: string;
  fields: readonly ClientCustomFieldRule[];
  answers: Readonly<Record<string, string>>;
  errors: Readonly<Record<string, string>>;
  onChange: (fieldId: string, value: string) => void;
}) {
  if (fields.length === 0) return null;
  return (
    <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <legend className="mb-2 text-sm font-medium">This client asks</legend>
      {fields.map((field) => {
        const id = `${idPrefix}-client-field-${field.id}`;
        const value = answers[field.id] ?? "";
        const common = { id, value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(field.id, event.target.value) };
        return (
          <Field key={field.id} id={id} label={field.label} required={field.required} error={errors[field.id]}>
            {field.type === "CHOICE" ? (
              <Select value={value} onValueChange={(next) => onChange(field.id, next)}>
                <SelectTrigger id={id} className="w-full" {...invalidProps(id, errors[field.id] ?? null)}>
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {field.options.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : field.type === "NUMBER" ? (
              <Input {...common} inputMode="decimal" autoComplete="off" className="tabular" />
            ) : field.type === "DATE" ? (
              <Input {...common} type="date" className="tabular" />
            ) : (
              <Input {...common} maxLength={CLIENT_CUSTOM_FIELD_ANSWER_MAX} autoComplete="off" />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}
