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
  const base = Array.from(title, (ch) => (ch.charCodeAt(0) < 0x20 || /[\\/:*?"<>|]/.test(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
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
