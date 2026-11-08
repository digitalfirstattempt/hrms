"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import type { SetParams } from "@/lib/list-params";

const NONE = "none";

/** What the list asks the API for from the URL: the live field filtered by, its value, and the live field sorted by. */
export type CustomFieldQuery = {
  customField?: string;
  customValue?: string;
  sortField?: string;
  sortDir?: "asc" | "desc";
};

/** The custom-field part of the list's URL, kept only while it names a live field (an archived one drops out quietly). */
export function customFieldQuery(fields: readonly CandidateField[] | undefined, params: URLSearchParams): CustomFieldQuery {
  const filterId = params.get("field");
  const value = params.get("fieldValue");
  const sortId = params.get("sort");
  const filter = fields?.find((f) => f.id === filterId);
  const sort = fields?.find((f) => f.id === sortId);
  return {
    customField: filter && value ? filter.id : undefined,
    customValue: filter && value ? value : undefined,
    sortField: sort?.id,
    sortDir: sort ? (params.get("dir") === "desc" ? "desc" : "asc") : undefined,
  };
}

/**
 * Filter and sort by a custom candidate field (T-986, F-112, D-933). The field, its value, the sort field and the direction
 * live in the URL (`?field`, `?fieldValue`, `?sort`, `?dir`); the value input follows the field's type. Renders nothing
 * until the Owner has defined a field. The API checks the value; its sentence shows in the list's error state.
 */
export function CustomFieldFilter({ params, setParams }: { params: URLSearchParams; setParams: SetParams }) {
  const { data } = useCandidateFields();
  const fields = data?.items ?? [];
  if (fields.length === 0) return null;
  const field = fields.find((f) => f.id === params.get("field"));
  const value = params.get("fieldValue") ?? "";
  const sort = fields.find((f) => f.id === params.get("sort"));

  return (
    <div className="grid gap-1">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
        <Select value={field?.id ?? NONE} onValueChange={(v) => setParams({ field: v === NONE ? null : v, fieldValue: null, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by custom field">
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
        {field && <ValueInput field={field} value={value} onChange={(v) => setParams({ fieldValue: v, page: null })} />}
        <Select value={sort?.id ?? NONE} onValueChange={(v) => setParams({ sort: v === NONE ? null : v, dir: null, page: null })}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Sort by custom field">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Newest first</SelectItem>
            {fields.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                Sort by {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {sort && (
          <Select value={params.get("dir") === "desc" ? "desc" : "asc"} onValueChange={(v) => setParams({ dir: v === "desc" ? "desc" : null, page: null })}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Sort direction">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="asc">Ascending</SelectItem>
              <SelectItem value="desc">Descending</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  );
}

/** The value control of the chosen field's type; a choice applies at once, typed text when the box loses focus or Enter is pressed. */
function ValueInput({ field, value, onChange }: { field: CandidateField; value: string; onChange: (value: string | null) => void }) {
  if (field.type === "SELECT" || field.type === "BOOLEAN") {
    const options =
      field.type === "BOOLEAN"
        ? [
            { v: "true", label: "Yes" },
            { v: "false", label: "No" },
          ]
        : field.options.map((o) => ({ v: o, label: o }));
    return (
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger className="w-full sm:w-44" aria-label={`${field.label} value`}>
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
      placeholder={field.type === "TEXT" ? "Contains…" : undefined}
      maxLength={500}
      className="sm:w-44"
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
