import { EMPLOYEE_DOCUMENT_EXTENSIONS, EMPLOYEE_DOCUMENT_MAX_BYTES } from "@fa/shared";

/** The file picker's `accept` list: PDF, JPG and PNG (the API checks the bytes too, D-056). */
export const DOCUMENT_ACCEPT = [...EMPLOYEE_DOCUMENT_EXTENSIONS, "application/pdf", "image/jpeg", "image/png"].join(",");

/** A sentence when the chosen document can't be uploaded, else `null`. The API checks again. */
export function documentProblem(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (!EMPLOYEE_DOCUMENT_EXTENSIONS.some((ext) => name.endsWith(ext))) return "The document must be a PDF, JPG or PNG file.";
  if (file.size === 0) return "The document is empty.";
  if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) return "The document must be 2 MB or smaller.";
  return null;
}
