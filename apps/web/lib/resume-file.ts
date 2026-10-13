/** The API's limits on a candidate's resume file (D-025): PDF, DOC or DOCX, at most 2 MB. Used by the staff candidate form and the vendor portal (T-701). */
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
