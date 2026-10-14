import {
  resumeType,
  RESUME_MAX_BYTES,
  type UploadedResume,
} from '../candidates/resume-file.js';

/**
 * The signed agreement is one PDF (T-704, D-048). It follows the resume file rules (D-023): the
 * type is checked by extension **and** first bytes, the stored MIME type comes from that check,
 * and the size limit is the same 2 MB; only the allow-list is narrower (no DOC or DOCX).
 */
export const AGREEMENT_MAX_BYTES = RESUME_MAX_BYTES;

export const AGREEMENT_MIME_TYPES = ['application/pdf'] as const;
export type AgreementMimeType = (typeof AGREEMENT_MIME_TYPES)[number];

/** True when a stored MIME type is one of `AGREEMENT_MIME_TYPES`. */
export function isAgreementMimeType(value: string): value is AgreementMimeType {
  return (AGREEMENT_MIME_TYPES as readonly string[]).includes(value);
}

/** The agreement's type when it is a real PDF by name and bytes; otherwise `null`. */
export function agreementType(
  file: UploadedResume,
): { extension: string; mimeType: AgreementMimeType } | null {
  const type = resumeType(file);
  if (!type || !isAgreementMimeType(type.mimeType)) return null;
  return { extension: type.extension, mimeType: type.mimeType };
}
