import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  isSupportRequestLive,
  SUPPORT_REQUEST_EVIDENCE_MAX,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { lockSupportRequest } from './support-data.js';

export const SUPPORT_EVIDENCE_NOT_FOUND = 'This file was not found.';
const NO_FILE = 'Choose a file to upload.';
const EMPTY_FILE = 'The file is empty.';
const WRONG_TYPE = 'The file must be a PDF, JPG or PNG.';

const logger = new Logger('SupportEvidence');

/**
 * Stores one file on a support request the caller may already see (T-1542, D-846), the way vendor ticket evidence is
 * stored (T-884): type by extension and first bytes, at most 2 MB, at most `SUPPORT_REQUEST_EVIDENCE_MAX` files, and only
 * while the request is live. The agency's own files are checked against its storage quota; the platform's are not. The
 * file is written first and removed when the row is refused, so none is left without a row.
 */
export async function addSupportEvidence(
  prisma: PrismaService,
  storage: FileStorageService,
  limits: LimitsService,
  requestId: string,
  file: UploadedDocument | undefined,
  by: { id: string; byAgency: boolean },
): Promise<void> {
  if (!file) throw new BadRequestException(NO_FILE);
  if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
  if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
    throw new BadRequestException(DOCUMENT_TOO_LARGE);
  }
  const type = documentType(file);
  if (!type) throw new BadRequestException(WRONG_TYPE);

  const key = storage.newKey(type.extension);
  await storage.write(key, file.buffer);
  try {
    await prisma.$transaction(async (tx) => {
      const locked = await lockSupportRequest(tx, requestId);
      if (!isSupportRequestLive(locked.status)) {
        throw new ConflictException(
          'This request is closed; it takes no more files.',
        );
      }
      const held = await tx.supportRequestEvidence.count({
        where: { requestId },
      });
      if (held >= SUPPORT_REQUEST_EVIDENCE_MAX) {
        throw new ConflictException(
          `A request holds at most ${SUPPORT_REQUEST_EVIDENCE_MAX} files.`,
        );
      }
      if (by.byAgency) {
        const owner = await tx.supportRequest.findUniqueOrThrow({
          where: { id: requestId },
          select: { agencyId: true },
        });
        await limits.assertWithin(
          tx,
          owner.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
      }
      await tx.supportRequestEvidence.create({
        data: {
          requestId,
          key,
          fileName: storedFileName(
            file.originalname,
            type.extension,
            'attachment',
          ),
          mimeType: type.mimeType,
          sizeBytes: file.size,
          uploadedById: by.id,
          byAgency: by.byAgency,
        },
      });
    });
  } catch (error) {
    // A failed cleanup must not replace the real refusal (409, 404, quota) with a 500.
    await storage.remove(key).catch((removeError: unknown) => {
      logger.error(
        `Support file ${key} was not removed: ${removeError instanceof Error ? removeError.name : 'unknown error'}.`,
      );
    });
    throw error;
  }
}

/** One file of a request the caller may already see, opened for streaming. */
export async function openSupportEvidence(
  prisma: PrismaService,
  storage: FileStorageService,
  requestId: string,
  evidenceId: string,
): Promise<StoredFile> {
  const row = await prisma.supportRequestEvidence.findFirst({
    where: { id: evidenceId, requestId },
    select: { id: true, key: true, fileName: true, mimeType: true },
  });
  if (!row) throw new NotFoundException(SUPPORT_EVIDENCE_NOT_FOUND);
  const file = await storage.read(row.key);
  if (!file) {
    logger.error(`Support file missing for ${row.id}.`);
    throw new NotFoundException(SUPPORT_EVIDENCE_NOT_FOUND);
  }
  return {
    stream: file.stream,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: file.size,
  };
}
