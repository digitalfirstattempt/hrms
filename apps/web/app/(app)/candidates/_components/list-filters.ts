import { activeFilterCount } from "@/components/patterns/filters-popover";
import type { ParamChanges } from "@/lib/list-params";

/** The URL keys of the filters in the Candidates "Filters" panel (T-2373); search and stage stay in the bar. */
export const CANDIDATE_PANEL_KEYS = [
  "location",
  "qualification",
  "industry",
  "notice",
  "owner",
  "status",
  "client",
  "vendor",
  "source",
  "gender",
  "ageFrom",
  "ageTo",
  "createdFrom",
  "createdTo",
  "field",
  "fieldValue",
  "sort",
  "dir",
] as const;

/** The typed boxes of the search form; the ones in the panel are only in the form while the panel is open. */
const TYPED_KEYS = ["q", "location", "qualification", "industry", "ageFrom", "ageTo", "createdFrom", "createdTo"] as const;

/** The panel's filters as the list reads them from the URL (already checked and limited to the role). */
export type CandidatePanelFilters = {
  location: string;
  /** Qualification contains (T-2467); optional so older callers count it as unset. */
  qualification?: string;
  /** Industry contains (T-2467). */
  industry?: string;
  notice: number | undefined;
  ownerId: string | undefined;
  status: string | undefined;
  clientId: string | undefined;
  vendorId: string | undefined;
  source: string | undefined;
  gender: string | undefined;
  minAge: number | undefined;
  maxAge: number | undefined;
  createdFrom: string | undefined;
  createdTo: string | undefined;
  customField: string | undefined;
  /** A custom-field sort chosen in the panel; it counts so a hidden sort never goes unnoticed. */
  sortField?: string | undefined;
};

/** How many panel filters are set; an age range or an added-date range counts once, a notice of 0 days counts, a custom-field sort counts. */
export function candidatePanelCount(f: CandidatePanelFilters): number {
  return activeFilterCount([
    f.location,
    f.qualification,
    f.industry,
    f.notice,
    f.ownerId,
    f.status,
    f.clientId,
    f.vendorId,
    f.source,
    f.gender,
    f.minAge !== undefined || f.maxAge !== undefined,
    Boolean(f.createdFrom || f.createdTo),
    f.customField,
    f.sortField,
  ]);
}

/**
 * The URL change a search form submit makes: each typed box that is in the form and differs from the URL, plus page 1.
 * A box that is not rendered (the panel is closed) leaves its key alone, and a submit that changes nothing returns `null`
 * so opening and closing the panel never jumps back to page 1.
 */
export function searchFormChanges(form: FormData, current: URLSearchParams): ParamChanges | null {
  const changes: ParamChanges = {};
  for (const key of TYPED_KEYS) {
    if (!form.has(key)) continue;
    const typed = String(form.get(key) ?? "").trim();
    if (typed !== (current.get(key) ?? "")) changes[key] = typed;
  }
  return Object.keys(changes).length === 0 ? null : { ...changes, page: null };
}
