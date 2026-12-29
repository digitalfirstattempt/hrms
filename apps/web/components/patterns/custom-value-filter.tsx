"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CustomField } from "@/lib/custom-field-list";
import type { SetParams } from "@/lib/list-params";

const NONE = "none";
/** Kinds whose value matches part of the stored text; a phone also takes only some of its digits. */
const CONTAINS: readonly CustomField["type"][] = ["TEXT", "TEXTAREA", "URL", "PHONE"];

/** The URL keys of a list's custom-field filter, for the panel's "Clear all". */
export const CUSTOM_FILTER_KEYS = ["field", "fieldValue"] as const;

/** What a list asks the API for from the URL: the live field filtered by and its value. */
export type CustomFilterQuery = { customField?: string; customValue?: string };

/** The custom-field filter of the list's URL, kept only while it names a live field (an archived or hidden one drops out quietly). */
export function customFilterQuery(fields: readonly CustomField[] | undefined, params: Pick<URLSearchParams, "get">): CustomFilterQuery {
  const field = fields?.find((f) => f.id === params.get("field"));
  const value = params.get("fieldValue");
  return field && value ? { customField: field.id, customValue: value } : {};
}

/**
 * Filter a list by one custom field of its record kind (T-986, D-933; every kind, T-2426): the field, then a value control
 * of the field's type, in the URL (`?field`, `?fieldValue`). Renders nothing until the Owner has defined a field. The API
 * checks the value; its sentence shows in the list's error state.
 */
export function CustomValueFilter({
  fields,
  params,
  setParams,
  className = "w-full",
  valueClassName = "w-full",
}: {
  fields: readonly CustomField[];
  params: Pick<URLSearchParams, "get">;
  setParams: SetParams;
  className?: string;
  valueClassName?: string;
}) {
  if (fields.length === 0) return null;
  const field = fields.find((f) => f.id === params.get("field"));
  return (
    <>
      <Select value={field?.id ?? NONE} onValueChange={(v) => setParams({ field: v === NONE ? null : v, fieldValue: null, page: null })}>
        <SelectTrigger className={className} aria-label="Filter by custom field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No custom field filter</SelectItem>
          {fields.map((f) => (
            <SelectItem key={f.id} value={f.id}>
              {f.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {field && <ValueInput field={field} value={params.get("fieldValue") ?? ""} className={valueClassName} onChange={(v) => setParams({ fieldValue: v, page: null })} />}
    </>
  );
}

/** The value control of the chosen field's type; a choice applies at once, typed text when the box loses focus or Enter is pressed. */
function ValueInput({ field, value, className, onChange }: { field: CustomField; value: string; className?: string; onChange: (value: string | null) => void }) {
  if (field.type === "SELECT" || field.type === "MULTISELECT" || field.type === "BOOLEAN") {
    const options =
      field.type === "BOOLEAN"
        ? [
            { v: "true", label: "Yes" },
            { v: "false", label: "No" },
          ]
        : field.options.map((o) => ({ v: o, label: o }));
    return (
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger className={className} aria-label={`${field.label} value`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Choose a value</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.v} value={o.v}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      key={`${field.id}:${value}`}
      defaultValue={value}
      type={field.type === "NUMBER" ? "number" : field.type === "DATE" ? "date" : "text"}
      aria-label={`${field.label} value`}
      placeholder={CONTAINS.includes(field.type) ? "Contains…" : undefined}
      maxLength={500}
      className={className}
      onBlur={(e) => {
        const next = e.currentTarget.value.trim();
        if (next !== value) onChange(next || null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}
