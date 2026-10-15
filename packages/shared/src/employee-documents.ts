import type { Role } from "./roles.js";

/**
 * Roles that upload, list, download and archive the documents of any employee (T-408, D-056).
 * Everyone else may only read (list and download) their own; a Manager, Team Lead or Recruiter has no
 * access to other people's documents. The API enforces it; the web app only hides the section.
 */
export const EMPLOYEE_DOCUMENT_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

/** Upload, archive, and read any employee's documents. */
export function canManageEmployeeDocuments(role: Role): boolean {
  return EMPLOYEE_DOCUMENT_ROLES.some((r) => r === role);
}

/** May this user list and download the documents of employee `employeeId`? Managers of all kinds and Recruiters: only their own. */
export function canReadEmployeeDocuments(user: { id: string; role: Role }, employeeId: string): boolean {
  return canManageEmployeeDocuments(user.role) || user.id === employeeId;
}

/** The types an employee document may be, as stored and served: PDF, JPG or PNG (checked by extension and first bytes). */
export const EMPLOYEE_DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type EmployeeDocumentMimeType = (typeof EMPLOYEE_DOCUMENT_MIME_TYPES)[number];

/** File extensions the document picker accepts (the API checks the bytes too). */
export const EMPLOYEE_DOCUMENT_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png"] as const;

/** Largest document accepted, in bytes: 2 MB, the same limit as a resume (D-023). */
export const EMPLOYEE_DOCUMENT_MAX_BYTES = 2 * 1024 * 1024;
