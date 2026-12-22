import { cleanCityList } from "@fa/shared";
import { formatPaiseFixed } from "@/lib/money";

/** Letters and digits that are hard to mix up when read out or typed (no 0/O, 1/l/I). */
const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A random 12-character password for a new vendor login, made in the browser; staff share it with the vendor. */
export function generatePassword(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(12));
  return Array.from(bytes, (b) => PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]).join("");
}

/** The API's limit on a vendor's agreement (D-050): a PDF, at most 2 MB, like a resume. */
export const AGREEMENT_MAX_BYTES = 2 * 1024 * 1024;
export const AGREEMENT_ACCEPT = ".pdf,application/pdf";

/** A sentence when the chosen agreement can't be uploaded, else `null`. The API checks again. */
export function agreementProblem(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf")) return "The agreement must be a PDF file.";
  if (file.size === 0) return "The agreement file is empty.";
  if (file.size > AGREEMENT_MAX_BYTES) return "The agreement must be 2 MB or smaller.";
  return null;
}

/** The replacement period for people ("90 days after joining"); `null` = not agreed. */
export function formatReplacementDays(days: number | null): string | null {
  if (days === null) return null;
  return `${days} ${days === 1 ? "day" : "days"} after joining`;
}

/** A vendor's sourcing capacity for people ("40 candidates a month"); `null` = not stated. */
export function formatSourcingCapacity(capacity: number | null): string | null {
  if (capacity === null) return null;
  return `${capacity} ${capacity === 1 ? "candidate" : "candidates"} a month`;
}

/** A typed, comma-separated list of cities → the list the API stores (trimmed, no blanks or repeats). */
export function parseCities(text: string): string[] {
  return cleanCityList(text.split(","));
}

/** A success rate from the API ("14.3%"); the API sends `null` when the vendor supplied nobody. */
export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

/** Average days from the API ("3.5 days", "1 day"); `null` when no candidate has been submitted yet. */
export function formatDays(value: number | null): string {
  if (value === null) return "—";
  return `${value} ${value === 1 ? "day" : "days"}`;
}

/** Columns of the performance table the API sorts by (T-707); the page is sorted on the server. */
export const PERFORMANCE_SORT_KEYS = ["name", "supplied", "placed", "successPercent"] as const;
export type PerformanceSortKey = (typeof PERFORMANCE_SORT_KEYS)[number];
/** A leading `-` sorts descending, as the API reads it. */
export type PerformanceSort = PerformanceSortKey | `-${PerformanceSortKey}`;

/** The default order: vendor name, A to Z. */
export const DEFAULT_PERFORMANCE_SORT: PerformanceSort = "name";

/** Every order in words, for the phone's sort choice where the sortable headers are hidden (T-2120). */
export const PERFORMANCE_SORT_LABEL: Record<PerformanceSort, string> = {
  name: "Vendor, A to Z",
  "-name": "Vendor, Z to A",
  "-supplied": "Most supplied",
  supplied: "Fewest supplied",
  "-placed": "Most placed",
  placed: "Fewest placed",
  "-successPercent": "Highest success rate",
  successPercent: "Lowest success rate",
};

/** The `sort` value from the URL, or the default when it is missing or not one of ours. */
export function parsePerformanceSort(value: string | null): PerformanceSort {
  const key = value?.startsWith("-") ? value.slice(1) : value;
  const known = PERFORMANCE_SORT_KEYS.find((k) => k === key);
  if (!known) return DEFAULT_PERFORMANCE_SORT;
  return value?.startsWith("-") ? `-${known}` : known;
}

/**
 * The sort after a click on a column header: the same column flips direction; a new column starts
 * with its most useful end (numbers largest first, the name A to Z).
 */
export function nextPerformanceSort(current: PerformanceSort, key: PerformanceSortKey): PerformanceSort {
  if (current === key) return `-${key}`;
  if (current === `-${key}`) return key;
  return key === "name" ? "name" : `-${key}`;
}

/** The `recruiter` URL value of the "Unmapped" choice in the recruiter filter (T-2081): vendors mapped to nobody. */
export const UNMAPPED_RECRUITER = "unmapped";

/** The API filter for the `recruiter` URL value: a recruiter id, `unmapped: true` for the Unmapped choice, or none. */
export function recruiterFilter(value: string | null): { recruiterId?: string; unmapped?: true } {
  if (!value) return {};
  return value === UNMAPPED_RECRUITER ? { unmapped: true } : { recruiterId: value };
}

/**
 * Why Owed is less than the vendor's unpaid payouts on Payments (T-2508): "₹69,000.00 unpaid payouts less ₹19,000.00
 * claw-back"; undefined with no claw-back open. Owed takes off a claw-back until it is recovered; Unpaid does not.
 */
export function owedHint({ closingPaise, openClawbackPaise }: { closingPaise: number; openClawbackPaise: number }): string | undefined {
  if (openClawbackPaise <= 0) return undefined;
  return `${formatPaiseFixed(closingPaise + openClawbackPaise)} unpaid payouts less ${formatPaiseFixed(openClawbackPaise)} claw-back`;
}
