import { CLIENT_TRACKER_FORM_LABEL } from "@fa/shared";
import { activeFilterCount } from "@/components/patterns/filters-popover";
import { isDay } from "@/lib/datetime";
import type { ClientTrackerParams } from "./queries";

export type TrackerSort = NonNullable<ClientTrackerParams["sort"]>;
/** A sortable column; a leading `-` in `TrackerSort` sorts descending, as the API reads it. */
export type TrackerSortKey = Exclude<TrackerSort, `-${string}`>;

const SORT_KEYS: Record<TrackerSortKey, "asc" | "desc"> = {
  // The first click's direction: times newest first, everything else A to Z or smallest first.
  createdAt: "desc",
  clientFormFilledAt: "desc",
  name: "asc",
  phone: "asc",
  email: "asc",
  qualification: "asc",
  experience: "asc",
  dateOfBirth: "asc",
  position: "asc",
  client: "asc",
  owner: "asc",
  vendor: "asc",
  stage: "asc",
  outcome: "asc",
  interview: "desc",
};

/** The default order: newest put forward first. */
export const DEFAULT_TRACKER_SORT: TrackerSort = "-createdAt";

/** The `sort` value from the URL, or the default when it is missing or not one of ours. */
export function parseTrackerSort(value: string | null): TrackerSort {
  const key = value?.startsWith("-") ? value.slice(1) : value;
  const known = (Object.keys(SORT_KEYS) as TrackerSortKey[]).find((k) => k === key);
  if (!known) return DEFAULT_TRACKER_SORT;
  return value?.startsWith("-") ? `-${known}` : known;
}

/** The sort after a click on a column header: the same column flips direction, a new one starts with its first direction. */
export function nextTrackerSort(current: TrackerSort, key: TrackerSortKey): TrackerSort {
  if (current === key) return `-${key}`;
  if (current === `-${key}`) return key;
  return SORT_KEYS[key] === "asc" ? key : `-${key}`;
}

/** The fresher / experienced choices in the API's words, with their labels. */
export const TRACKER_EXPERIENCE_LABEL: Record<NonNullable<ClientTrackerParams["experience"]>, string> = { FRESHER: "Fresher", EXPERIENCED: "Experienced" };

/** The client form choices in the API's words; the rows' own marker reads the same (`clientFormText`). */
export const TRACKER_FORM_LABEL: Record<NonNullable<ClientTrackerParams["form"]>, string> = CLIENT_TRACKER_FORM_LABEL;

/** The URL keys of the filters in the tracker's "Filters" panel; client, position and search stay in the bar. */
export const TRACKER_PANEL_KEYS = ["qualification", "experience", "owner", "vendor", "interviewFrom", "interviewTo", "form", "filledFrom", "filledTo", "dobFrom", "dobTo"] as const;

/** One of a label map's keys from the URL, or undefined for a missing or unknown value. */
function choice<T extends string>(labels: Record<T, string>, value: string | null): T | undefined {
  return (Object.keys(labels) as T[]).find((k) => k === value);
}

const day = (value: string | null) => (value && isDay(value) ? value : undefined);

/** Every tracker filter as the API takes it, read from the URL; unknown choices and impossible days are left out. */
export function trackerFilters(params: Pick<URLSearchParams, "get">): Omit<ClientTrackerParams, "page" | "pageSize" | "sort"> {
  return {
    clientId: params.get("client") || undefined,
    requirementId: params.get("requirement") || undefined,
    q: params.get("q") || undefined,
    qualification: params.get("qualification") || undefined,
    experience: choice(TRACKER_EXPERIENCE_LABEL, params.get("experience")),
    ownerId: params.get("owner") || undefined,
    interviewFrom: day(params.get("interviewFrom")),
    interviewTo: day(params.get("interviewTo")),
    form: choice(TRACKER_FORM_LABEL, params.get("form")),
    vendorId: params.get("vendor") || undefined,
    filledFrom: day(params.get("filledFrom")),
    filledTo: day(params.get("filledTo")),
    dobFrom: day(params.get("dobFrom")),
    dobTo: day(params.get("dobTo")),
  };
}

type TrackerFilters = ReturnType<typeof trackerFilters>;

/** How many panel filters are set; each date range counts once. */
export function trackerPanelCount(f: TrackerFilters): number {
  return activeFilterCount([f.qualification, f.experience, f.ownerId, f.vendorId, f.interviewFrom ?? f.interviewTo, f.form, f.filledFrom ?? f.filledTo, f.dobFrom ?? f.dobTo]);
}

/** Whether any filter narrows the tracker, for the empty state's words. */
export function trackerFiltered(f: TrackerFilters): boolean {
  return activeFilterCount(Object.values(f)) > 0;
}
