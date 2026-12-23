/** Years rounded to at most `digits` decimals, without trailing zeros. */
export function roundedYears(months: number, digits: number): string {
  return String(Math.round((months / 12) * 10 ** digits) / 10 ** digits);
}

/** Work experience for a table cell or an export: "Fresher", "8 mos", "1 yr", "2.5 yrs"; null when not recorded. */
export function formatExperience(months: number | null): string | null {
  if (months === null) return null;
  if (months === 0) return "Fresher";
  if (months < 12) return `${months} ${months === 1 ? "mo" : "mos"}`;
  const y = roundedYears(months, 1);
  return `${y} ${y === "1" ? "yr" : "yrs"}`;
}
