import { clientDisplayName, type RequirementSalaryBasis } from "@fa/shared";
import { salaryRangeText } from "@/lib/salary";

/** Largest experience the API takes, in months (50 years). */
export const MAX_EXPERIENCE_MONTHS = 600;

/**
 * Typed years and months as whole months: `null` when both are empty, `undefined` when either is
 * not a whole number or the total is over 50 years. (The staff candidate form has the same rule in
 * `candidates/_components/format.ts`; T-039 moves the shared helpers to `lib/`.)
 */
export function experienceToMonths(yearsText: string, monthsText: string): number | null | undefined {
  const y = yearsText.trim();
  const m = monthsText.trim();
  if (y === "" && m === "") return null;
  if (!/^\d*$/.test(y) || !/^\d*$/.test(m)) return undefined;
  const total = Number(y || "0") * 12 + Number(m || "0");
  return total <= MAX_EXPERIENCE_MONTHS ? total : undefined;
}

/** The notice periods a vendor picks from, in days (0 = can join at once). */
export const NOTICE_CHOICES = [0, 15, 30, 45, 60, 90] as const;

export function noticeLabel(days: number) {
  return days === 0 ? "Can join at once" : `${days} days`;
}

/** The file name of "Download all JDs" (the API's header says the same). */
export const ALL_JDS_FILE_NAME = "Assigned-JDs.zip";

/** The file name for a downloaded JD: the title without characters a file name cannot hold, plus "-JD.txt" (as the API's header). */
export function jdFileName(title: string): string {
  const spaced = Array.from(title, (ch) => (ch.charCodeAt(0) < 0x20 || /[\\/:*?"<>|]/.test(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  // Cut by characters, not UTF-16 units, so an emoji is never split into a lone surrogate.
  const base = Array.from(spaced).slice(0, 120).join("").trim();
  return `${base || "Job description"}-JD.txt`;
}

/** Experience in a table cell: "Fresher", "8 mos", "1 yr", "2 yrs 3 mos". */
export function formatExperienceMonths(months: number | null) {
  if (months === null) return null;
  if (months === 0) return "Fresher";
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const y = years > 0 ? `${years} ${years === 1 ? "yr" : "yrs"}` : "";
  const m = rest > 0 ? `${rest} ${rest === 1 ? "mo" : "mos"}` : "";
  return [y, m].filter(Boolean).join(" ");
}

/** A requirement in the submit form's picker: its title and location, never a client. */
export function requirementLabel(requirement: { title: string; location: string | null }) {
  return requirement.location ? `${requirement.title} · ${requirement.location}` : requirement.title;
}

/**
 * The picker's choices with the chosen one always present: a search or a later page can drop it from the
 * list, and the select could then no longer show what is chosen.
 */
export function withSelected<T extends { id: string }>(choices: T[], selected: T | null): T[] {
  return selected && !choices.some((choice) => choice.id === selected.id) ? [selected, ...choices] : choices;
}

/**
 * The job a "Submit candidate" link named (`/vendor/submit?job=<id>`, T-2372, D-22372) among the vendor's assigned
 * requirements, or null: no id, not loaded yet, or not one of this vendor's open jobs (the form then opens unchosen).
 */
export function linkedJob<T extends { id: string }>(items: readonly T[] | undefined, jobId: string | null): T | null {
  if (!jobId || !items) return null;
  return items.find((item) => item.id === jobId) ?? null;
}

/**
 * The rows of the job pinned beside the submit wizard (T-2375, D-22375, spec PT-7): the client as an outside reader
 * sees it ("Confidential Client" when staff hide the name, spec R4), the location and the salary range with its basis.
 * An empty value reads "Not stated" in `PinnedRecordCard`.
 */
export function pinnedJobRows(requirement: {
  clientName: string | null;
  location: string | null;
  salaryMinPaise: number | null;
  salaryMaxPaise: number | null;
  salaryBasis: RequirementSalaryBasis;
}): { label: string; value: string | null }[] {
  return [
    { label: "Client", value: clientDisplayName(requirement.clientName) },
    { label: "Location", value: requirement.location?.trim() || null },
    { label: "Salary", value: salaryRangeText(requirement) },
  ];
}
