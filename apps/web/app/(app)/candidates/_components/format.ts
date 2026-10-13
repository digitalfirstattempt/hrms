import { MAX_EXPERIENCE_MONTHS } from "../../leads/_components/format";

// One copy each: the code format lives with the pipeline board, the experience text with leads (T-306).
export { candidateCode } from "../pipeline/_components/format";
export { formatExperience } from "../../leads/_components/format";
export { vendorCode } from "../../vendors/_components/format";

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

/** Whole number for a number input: empty is `null`. The input's min / max / step catch the rest. */
export function wholeOrNull(text: string): number | null {
  return text.trim() === "" ? null : Number(text);
}
