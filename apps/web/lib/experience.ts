/** Work experience as whole months, shared by candidates and leads (T-039). */

/** Largest experience the API takes, in months (`MAX_EXPERIENCE_MONTHS`, 50 years). */
export const MAX_EXPERIENCE_MONTHS = 600;

/** Years rounded to at most `digits` decimals, without trailing zeros. */
export function roundedYears(months: number, digits: number) {
  return String(Math.round((months / 12) * 10 ** digits) / 10 ** digits);
}

/** Experience for a table cell: "Fresher", "8 mos", "1 yr", "2.5 yrs". */
export function formatExperience(months: number | null) {
  if (months === null) return null;
  if (months === 0) return "Fresher";
  if (months < 12) return `${months} ${months === 1 ? "mo" : "mos"}`;
  const y = roundedYears(months, 1);
  return `${y} ${y === "1" ? "yr" : "yrs"}`;
}
