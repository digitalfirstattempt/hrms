import { MAX_EXPERIENCE_MONTHS } from "@/lib/experience";

// The resume file rules are shared with the vendor portal (T-701).
export { RESUME_ACCEPT, RESUME_MAX_BYTES, resumeProblem } from "@/lib/resume-file";

/**
 * Typed years and months as whole months: `null` when both are empty, `undefined` when either is
 * not a whole number or the total is over 50 years.
 */
export function experienceToMonths(yearsText: string, monthsText: string): number | null | undefined {
  const y = yearsText.trim();
  const m = monthsText.trim();
  if (y === "" && m === "") return null;
  if (!/^\d*$/.test(y) || !/^\d*$/.test(m)) return undefined;
  const total = Number(y || "0") * 12 + Number(m || "0");
  return total <= MAX_EXPERIENCE_MONTHS ? total : undefined;
}

/** Whole months split for the two experience inputs. */
export function monthsToYearsAndMonths(months: number | null): { years: string; months: string } {
  if (months === null) return { years: "", months: "" };
  return { years: String(Math.floor(months / 12)), months: String(months % 12) };
}

/**
 * What a parsed resume puts in the two experience inputs (T-2354): the split when the resume gave a figure and both
 * inputs are empty, else null so nothing the recruiter typed is overwritten.
 */
export function experienceFromResume(
  parsedMonths: number | null,
  yearsText: string,
  monthsText: string,
): { years: string; months: string } | null {
  if (parsedMonths === null || yearsText.trim() !== "" || monthsText.trim() !== "") return null;
  return monthsToYearsAndMonths(parsedMonths);
}
