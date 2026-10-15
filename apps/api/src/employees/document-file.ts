import { extname } from 'node:path';
import {
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  type EmployeeDocumentMimeType,
} from '@fa/shared';
import {
  hasSignature,
  type UploadedResume,
} from '../candidates/resume-file.js';

/** The part of a multer upload the document rules read (memory storage); the same shape as a resume. */
export type UploadedDocument = UploadedResume;

export type DocumentType = {
  extension: string;
  mimeType: EmployeeDocumentMimeType;
};

const TYPES: Record<
  string,
  { extension: string; mimeType: EmployeeDocumentMimeType; magic: number[] }
> = {
  '.pdf': {
    extension: '.pdf',
    mimeType: 'application/pdf',
    magic: [0x25, 0x50, 0x44, 0x46], // %PDF
  },
  '.jpg': {
    extension: '.jpg',
    mimeType: 'image/jpeg',
    magic: [0xff, 0xd8, 0xff],
  },
  '.jpeg': {
    extension: '.jpg',
    mimeType: 'image/jpeg',
    magic: [0xff, 0xd8, 0xff],
  },
  '.png': {
    extension: '.png',
    mimeType: 'image/png',
    magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
};

/** True when a stored MIME type is one of `EMPLOYEE_DOCUMENT_MIME_TYPES`. */
export function isDocumentMimeType(
  value: string,
): value is EmployeeDocumentMimeType {
  return (EMPLOYEE_DOCUMENT_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * The document's type when its extension is PDF, JPG/JPEG or PNG **and** its first bytes are
 * that format's signature; otherwise `null`. The client's MIME type is never trusted: the stored
 * and served type comes from here. The storage extension is normalised (`.jpeg` is stored `.jpg`).
 */
export function documentType(file: UploadedDocument): DocumentType | null {
  const type = TYPES[extname(file.originalname).toLowerCase()];
  if (!type || !hasSignature(file.buffer, type.magic)) return null;
  return { extension: type.extension, mimeType: type.mimeType };
}
