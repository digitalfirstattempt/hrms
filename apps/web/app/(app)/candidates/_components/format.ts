import { MAX_EXPERIENCE_MONTHS } from "../../leads/_components/format";

// One copy each: the code format lives with the pipeline board, the experience text with leads (T-306).
export { candidateCode } from "../pipeline/_components/format";
export { formatExperience } from "../../leads/_components/format";
export { vendorCode } from "../../vendors/_components/format";

/** The API's limits on a candidate's resume file (D-025): PDF, DOC or DOCX, at most 2 MB. */
export const RESUME_MAX_BYTES = 2 * 1024 * 1024;
export const RESUME_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const RESUME_EXTENSIONS = [".pdf", ".doc", ".docx"];

/** A sentence when the chosen resume can't be uploaded, else `null`. The API checks again. */
export function resumeProblem(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (!RESUME_EXTENSIONS.some((ext) => name.endsWith(ext))) return "The resume must be a PDF, DOC or DOCX file.";
  if (file.size === 0) return "The resume file is empty.";
  if (file.size > RESUME_MAX_BYTES) return "The resume must be 2 MB or smaller.";
  return null;
}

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
