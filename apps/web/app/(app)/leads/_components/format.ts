/** Largest experience the API takes, in months (`MAX_EXPERIENCE_MONTHS`, 50 years). */
export const MAX_EXPERIENCE_MONTHS = 600;

/** Human code of the candidate a lead became, "CAND-0012". */
export function candidateCode(code: number) {
  return `CAND-${String(code).padStart(4, "0")}`;
}

/** Years rounded to at most `digits` decimals, without trailing zeros. */
function years(months: number, digits: number) {
  return String(Math.round((months / 12) * 10 ** digits) / 10 ** digits);
}

/** Experience for a table cell: "Fresher", "8 mos", "1 yr", "2.5 yrs". */
export function formatExperience(months: number | null) {
  if (months === null) return null;
  if (months === 0) return "Fresher";
  if (months < 12) return `${months} ${months === 1 ? "mo" : "mos"}`;
  const y = years(months, 1);
  return `${y} ${y === "1" ? "yr" : "yrs"}`;
}

/**
 * Typed years ("2.5", "0", "") as whole months: `null` for empty, `undefined` when it isn't a
 * number from 0 to 50 years.
 */
export function experienceInputToMonths(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  if (!/^\d+(\.\d+)?$/.test(value)) return undefined;
  const months = Math.round(Number(value) * 12);
  return months <= MAX_EXPERIENCE_MONTHS ? months : undefined;
}

/** Whole months as the years input value; two decimals so every month count reads back the same. */
export function monthsToExperienceInput(months: number | null) {
  return months === null ? "" : years(months, 2);
}
