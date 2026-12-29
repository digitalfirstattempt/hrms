"use client";

import { CustomValueFilter, customFilterQuery, type CustomFilterQuery } from "@/components/patterns/custom-value-filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCandidateFields, type CandidateField } from "@/lib/candidate-fields";
import type { SetParams } from "@/lib/list-params";

const NONE = "none";

/** What the list asks the API for from the URL: the live field filtered by, its value, and the live field sorted by. */
export type CustomFieldQuery = CustomFilterQuery & {
  sortField?: string;
  sortDir?: "asc" | "desc";
};

/** The custom-field part of the list's URL, kept only while it names a live field (an archived one drops out quietly). */
export function customFieldQuery(fields: readonly CandidateField[] | undefined, params: URLSearchParams): CustomFieldQuery {
  const sortId = params.get("sort");
  const sort = fields?.find((f) => f.id === sortId);
  return {
    ...customFilterQuery(fields, params),
    sortField: sort?.id,
    sortDir: sort ? (params.get("dir") === "desc" ? "desc" : "asc") : undefined,
  };
}

/**
 * Filter and sort by a custom candidate field (T-986, F-112, D-933). The field, its value, the sort field and the direction
 * live in the URL (`?field`, `?fieldValue`, `?sort`, `?dir`); the filter half is the shared `CustomValueFilter`. Renders nothing
 * until the Owner has defined a field. The API checks the value; its sentence shows in the list's error state.
 */
export function CustomFieldFilter({ params, setParams }: { params: URLSearchParams; setParams: SetParams }) {
  const { data } = useCandidateFields();
  const fields = data?.items ?? [];
  if (fields.length === 0) return null;
  const sort = fields.find((f) => f.id === params.get("sort"));

  return (
    <div className="grid gap-1">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
        <CustomValueFilter fields={fields} params={params} setParams={setParams} className="w-full sm:w-48" valueClassName="w-full sm:w-44" />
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
