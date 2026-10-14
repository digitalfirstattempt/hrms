import { extname } from 'node:path';

/** Largest resume accepted, in bytes (2 MB, as in the old system). */
export const RESUME_MAX_BYTES = 2 * 1024 * 1024;

/** The part of a multer upload the resume rules read (memory storage). */
export type UploadedResume = {
  originalname: string;
  size: number;
  buffer: Buffer;
};

/** The types a resume may be, as stored in `candidates.resumeMimeType` and served. */
export const RESUME_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;
export type ResumeMimeType = (typeof RESUME_MIME_TYPES)[number];

/** True when a stored MIME type is one of `RESUME_MIME_TYPES`. */
export function isResumeMimeType(value: string): value is ResumeMimeType {
  return (RESUME_MIME_TYPES as readonly string[]).includes(value);
}

export type ResumeType = { extension: string; mimeType: ResumeMimeType };

const TYPES: Record<string, { mimeType: ResumeMimeType; magic: number[] }> = {
  '.pdf': { mimeType: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  '.docx': {
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [0x50, 0x4b, 0x03, 0x04], // PK\x03\x04 (zip)
  },
  '.doc': {
    mimeType: 'application/msword',
    magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], // OLE compound file
  },
};

/**
 * The resume's type when its extension is PDF, DOC or DOCX **and** its first bytes are that
 * format's signature; otherwise `null`. The client's MIME type is never trusted: the stored
 * and served type comes from here.
 */
export function resumeType(file: UploadedResume): ResumeType | null {
  const extension = extname(file.originalname).toLowerCase();
  const type = TYPES[extension];
  if (!type) return null;
  if (!hasSignature(file.buffer, type.magic)) return null;
  return { extension, mimeType: type.mimeType };
}

/** True when the buffer starts with exactly these bytes (a file format's magic number). */
export function hasSignature(
  buffer: Buffer,
  magic: readonly number[],
): boolean {
  const head = buffer.subarray(0, magic.length);
  return (
    head.length === magic.length && magic.every((byte, i) => head[i] === byte)
  );
}

/**
 * The file name to keep for a download: the base name the browser sent, without any
 * directory part or control characters, at most 200 characters (extension kept).
 * `fallback` is the base name used when nothing usable is left (`resume.pdf`).
 */
export function storedFileName(
  originalName: string,
  extension: string,
  fallback = 'resume',
): string {
  const base = originalName.split(/[\\/]/).pop() ?? '';
  const clean = [...base]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .trim();
  if (clean.length === 0 || clean === extension)
    return `${fallback}${extension}`;
  if (clean.length <= 200) return clean;
  return `${clean.slice(0, 200 - extension.length)}${extension}`;
}
