import { BadRequestException } from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  registrationDocumentsFor,
  VENDOR_REGISTRATION_DOCUMENT_FIELDS,
  VENDOR_REGISTRATION_DOCUMENTS,
  type VendorRegistrationDocument,
  type VendorType,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { LimitsService } from '../limits/limits.service.js';

/** The files of a registration form by field name, as multer's `FileFieldsInterceptor` hands them over. */
export type RegistrationFiles = Partial<Record<string, UploadedDocument[]>>;

/** One checked document, already written to storage. */
export type StoredRegistrationDocument = {
  document: VendorRegistrationDocument;
  key: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

const NOT_FOR_TYPE = (label: string) =>
  `${label} is not asked for this vendor type. Remove it and send again.`;

/**
 * Checks the files of a registration against what `vendorType` needs (T-2065, D-2142): every required one present, none
 * meant for the other type, each non-empty, at most 2 MB and really a PDF, JPG or PNG (by its bytes). The 400 names
 * each missing document by field, so the form can show it by its input. Only then are the files written; the caller
 * removes them (`removeStored`) when the registration does not go through.
 */
export async function storeRegistrationDocuments(
  storage: FileStorageService,
  vendorType: VendorType,
  files: RegistrationFiles | undefined,
): Promise<StoredRegistrationDocument[]> {
  const wanted = registrationDocumentsFor(vendorType);
  const fields: Record<string, string[]> = {};
  for (const field of VENDOR_REGISTRATION_DOCUMENT_FIELDS) {
    const file = files?.[field]?.[0];
    const document = wanted.find((d) => d.field === field);
    if (!document) {
      if (file) {
        const label =
          VENDOR_REGISTRATION_DOCUMENTS.find((d) => d.field === field)?.label ??
          'This document';
        fields[field] = [NOT_FOR_TYPE(label)];
      }
      continue;
    }
    if (!file) fields[field] = [`${document.label} is needed.`];
    else if (file.size === 0) fields[field] = ['The file is empty.'];
    else if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
      fields[field] = [DOCUMENT_TOO_LARGE];
    } else if (!documentType(file)) {
      fields[field] = ['The file must be a PDF, JPG or PNG.'];
    }
  }
  if (Object.keys(fields).length > 0) {
    throw new BadRequestException({
      statusCode: 400,
      message: Object.values(fields).flat(),
      error: 'Bad Request',
      fields,
    });
  }
  const stored: StoredRegistrationDocument[] = [];
  try {
    for (const document of wanted) {
      const file = files?.[document.field]?.[0];
      const type = file ? documentType(file) : null;
      if (!file || !type) continue;
      const key = storage.newKey(type.extension);
      await storage.write(key, file.buffer);
      stored.push({
        document,
        key,
        fileName: storedFileName(file.originalname, type.extension, 'document'),
        mimeType: type.mimeType,
        sizeBytes: file.size,
      });
    }
  } catch (error) {
    await removeStored(storage, stored);
    throw error;
  }
  return stored;
}

/**
 * Deletes files written by `storeRegistrationDocuments` for a registration that failed. Best effort: every file is
 * tried, and a failed removal never replaces the error that made the registration fail (its caller rethrows that one).
 */
export async function removeStored(
  storage: FileStorageService,
  stored: readonly StoredRegistrationDocument[],
): Promise<void> {
  await Promise.allSettled(stored.map((s) => storage.remove(s.key)));
}

/**
 * Inside the registration's transaction, once the vendor row exists: one document request per file, already
 * SUBMITTED with version 1, so staff review, correct or accept it like a file sent through the portal. The request
 * is "asked" by the staff actor of the registration (the link's issuer or the Owner) and "sent" by the vendor (no
 * actor). The files count against the agency's storage limit.
 */
export async function createRegistrationRequests(
  tx: Prisma.TransactionClient,
  limits: LimitsService,
  ctx: { vendorId: string; agencyId: string; actorId: string },
  stored: readonly StoredRegistrationDocument[],
): Promise<void> {
  await limits.assertWithin(
    tx,
    ctx.agencyId,
    'STORAGE_BYTES',
    stored.reduce((sum, s) => sum + s.sizeBytes, 0),
  );
  for (const s of stored) {
    const request = await tx.vendorDocumentRequest.create({
      data: {
        vendorId: ctx.vendorId,
        kind: s.document.kind,
        label: s.document.label,
        status: 'SUBMITTED',
        fileCount: 1,
        createdById: ctx.actorId,
        files: {
          create: {
            version: 1,
            key: s.key,
            fileName: s.fileName,
            mimeType: s.mimeType,
            sizeBytes: s.sizeBytes,
          },
        },
      },
      select: { id: true },
    });
    await tx.vendorDocumentRequestEvent.create({
      data: {
        requestId: request.id,
        vendorId: ctx.vendorId,
        kind: 'REQUESTED',
        comment: 'Asked for at registration.',
        actorId: ctx.actorId,
      },
    });
    await tx.vendorDocumentRequestEvent.create({
      data: {
        requestId: request.id,
        vendorId: ctx.vendorId,
        kind: 'SUBMITTED',
        fileVersion: 1,
        actorId: null,
      },
    });
  }
}
