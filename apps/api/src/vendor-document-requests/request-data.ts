import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  isVendorDocRequestOpen,
  VENDOR_DOC_REQUEST_MAX_FILES,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
  VENDOR_DOC_REQUEST_UPLOAD_STATUSES,
  type VendorDocRequestEventKind,
  type VendorDocRequestStatus,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import { createNotifications } from '../common/create-notifications.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { StoredFile } from '../common/stored-file-download.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { VENDOR_NOT_FOUND } from '../vendors/vendor-access.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  PortalDocRequestResponse,
  VendorDocRequestFileResponse,
  VendorDocRequestResponse,
} from './dto/vendor-document-request.response.js';
import { LimitsService } from '../limits/limits.service.js';

export const REQUEST_NOT_FOUND = 'This document request was not found.';
export const FILE_NOT_FOUND = 'This file was not found.';
const MOVED = 'This request changed. Reload and try again.';
const NO_FILE = 'Choose a file to upload.';
const EMPTY_FILE = 'The file is empty.';
const WRONG_TYPE = 'The file must be a PDF, JPG or PNG.';

const logger = new Logger('VendorDocumentRequests');

const FILE_SELECT = {
  id: true,
  version: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} satisfies Prisma.VendorDocumentRequestFileSelect;

/** Everything a request response is made of (T-877). Never a storage key. */
export const REQUEST_SELECT = {
  id: true,
  kind: true,
  label: true,
  status: true,
  createdAt: true,
  createdBy: { select: PERSON_SELECT },
  files: { select: FILE_SELECT, orderBy: { version: 'asc' } },
  events: {
    where: { comment: { not: null } },
    select: { comment: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
} satisfies Prisma.VendorDocumentRequestSelect;

export type RequestRow = Prisma.VendorDocumentRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}>;

/** The portal's read adds the whole history, bounded per request: one request event, at most `VENDOR_DOC_REQUEST_MAX_FILES` submissions and corrections, at most `VENDOR_DOC_REQUEST_MAX_COMMENTS` comments and one closing event. */
export const PORTAL_REQUEST_SELECT = {
  id: true,
  kind: true,
  label: true,
  status: true,
  createdAt: true,
  files: { select: FILE_SELECT, orderBy: { version: 'asc' } },
  events: {
    select: {
      id: true,
      kind: true,
      comment: true,
      fileVersion: true,
      actorId: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.VendorDocumentRequestSelect;

type PortalRow = Prisma.VendorDocumentRequestGetPayload<{
  select: typeof PORTAL_REQUEST_SELECT;
}>;

function fileResponse(
  row: RequestRow['files'][number],
): VendorDocRequestFileResponse {
  return {
    id: row.id,
    version: row.version,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedAt: row.createdAt.toISOString(),
  };
}

export function staffRequestResponse(
  row: RequestRow,
  mayAct: boolean,
): VendorDocRequestResponse {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    status: row.status,
    requestedBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    latestComment: row.events[0]?.comment ?? null,
    files: row.files.map(fileResponse),
    canAct: mayAct && isVendorDocRequestOpen(row.status),
  };
}

/** `canUpload` also needs the review not rejected, so the caller says whether it is. */
export function portalRequestResponse(
  row: PortalRow,
  reviewRejected: boolean,
): PortalDocRequestResponse {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    files: row.files.map(fileResponse),
    history: row.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      comment: e.comment,
      fileVersion: e.fileVersion,
      byVendor: e.actorId === null,
      at: e.createdAt.toISOString(),
    })),
    canUpload:
      !reviewRejected &&
      VENDOR_DOC_REQUEST_UPLOAD_STATUSES.some((s) => s === row.status),
  };
}

/**
 * Locks the vendor row (the lock the review's own steps take) and 409s when its review is rejected (D-334). A request
 * is created or a file stored only after this, so a rejection that commits first is always seen. Take it before
 * `lockRequest`, never after. Returns what a notice about the vendor needs.
 */
export async function lockVendorOpen(
  tx: Prisma.TransactionClient,
  vendorId: string,
): Promise<{
  name: string;
  code: number;
  ownerId: string;
  agencyId: string;
}> {
  const [row] = await tx.$queryRaw<
    {
      verificationStatus: string;
      name: string;
      code: number;
      ownerId: string;
      agencyId: string;
    }[]
  >`
    SELECT "verificationStatus", "name", "code", "ownerId", "agencyId" FROM "vendors"
    WHERE "id" = ${vendorId} AND "archivedAt" IS NULL FOR UPDATE`;
  if (!row) throw new NotFoundException(VENDOR_NOT_FOUND);
  if (row.verificationStatus === 'REJECTED') {
    throw new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
  }
  return {
    name: row.name,
    code: row.code,
    ownerId: row.ownerId,
    agencyId: row.agencyId,
  };
}

/**
 * Locks the request row and returns what a step needs, so staff steps and a vendor upload on one request run one after
 * another. 404 when the row is gone or is another vendor's (`vendorId` is the one the caller was allowed to see).
 */
export async function lockRequest(
  tx: Prisma.TransactionClient,
  id: string,
  vendorId: string,
): Promise<{
  status: VendorDocRequestStatus;
  fileCount: number;
  label: string;
}> {
  const [row] = await tx.$queryRaw<
    {
      status: VendorDocRequestStatus;
      fileCount: number;
      label: string;
      vendorId: string;
    }[]
  >`SELECT "status", "fileCount", "label", "vendorId" FROM "vendor_document_requests"
    WHERE "id" = ${id} FOR UPDATE`;
  if (!row || row.vendorId !== vendorId) {
    throw new NotFoundException(REQUEST_NOT_FOUND);
  }
  return { status: row.status, fileCount: row.fileCount, label: row.label };
}

/**
 * Tells the people who review a vendor's documents that it sent or resent a file (T-1011, D-570): the vendor's own
 * manager (a Manager, or the Owner when the Owner runs the vendor) and every active Owner, the same people as a vendor
 * ticket. A Manager of another vendor is never told, and nobody is told twice about a vendor until they read the first
 * notice (D-570). Written in the file's own transaction, so the notice and the
 * `SUBMITTED` status stand or fall together. The sentence holds the vendor, the request and the version, never a file.
 */
async function notifyFileSent(
  tx: Prisma.TransactionClient,
  vendor: { name: string; code: number; ownerId: string; agencyId: string },
  request: { label: string },
  resent: boolean,
): Promise<void> {
  const people = await tx.user.findMany({
    where: {
      ...inAgency(vendor),
      archivedAt: null,
      OR: [{ role: 'BOSS' }, { id: vendor.ownerId }],
    },
    select: { id: true },
  });
  const who = `${vendor.name} (VEN-${String(vendor.code).padStart(4, '0')})`;
  // A person with an unread notice about this vendor is not told again until they open it (the vendor row is locked
  // by the caller, so two files cannot both pass this check). The sentence starts with `who`, which is the match.
  const told = await tx.notification.findMany({
    where: {
      kind: 'VENDOR_FILE_SUBMITTED',
      readAt: null,
      userId: { in: people.map((p) => p.id) },
      message: { startsWith: `${who} ` },
    },
    select: { userId: true },
  });
  const unread = new Set(told.map((n) => n.userId));
  await createNotifications(
    tx,
    people
      .filter((p) => !unread.has(p.id))
      .map((p) => ({
        userId: p.id,
        kind: 'VENDOR_FILE_SUBMITTED' as const,
        message: `${who} ${resent ? 'sent a corrected file' : 'sent a file'} for ${request.label}.`,
      })),
  );
}

/**
 * One step of a request: a status-guarded `updateMany` and its history row, together (D-335). Call it under
 * `lockRequest`; `from` is the statuses the step allows and `message` the 409 sentence for any other.
 */
export async function recordStep(
  tx: Prisma.TransactionClient,
  step: {
    requestId: string;
    vendorId: string;
    current: VendorDocRequestStatus;
    from: readonly VendorDocRequestStatus[];
    notAllowed: string;
    to: VendorDocRequestStatus;
    kind: VendorDocRequestEventKind;
    comment: string | null;
    fileVersion: number | null;
    actorId: string | null;
    data?: Prisma.VendorDocumentRequestUpdateManyMutationInput;
  },
): Promise<void> {
  if (!step.from.includes(step.current)) {
    throw new ConflictException(step.notAllowed);
  }
  const { count } = await tx.vendorDocumentRequest.updateMany({
    where: { id: step.requestId, status: step.current },
    data: { status: step.to, ...step.data },
  });
  if (count !== 1) throw new ConflictException(MOVED);
  await tx.vendorDocumentRequestEvent.create({
    data: {
      requestId: step.requestId,
      vendorId: step.vendorId,
      kind: step.kind,
      comment: step.comment,
      fileVersion: step.fileVersion,
      actorId: step.actorId,
    },
  });
}

/**
 * Stores a vendor's file as the next version of a request it may already see (T-877, D-333): type by extension and first
 * bytes, at most 2 MB, at most `VENDOR_DOC_REQUEST_MAX_FILES` versions, only from Requested or Correction needed. The file
 * is written first and removed when the row is refused, so no file is left without a row.
 */
export async function addVersion(
  prisma: PrismaService,
  storage: FileStorageService,
  limits: LimitsService,
  request: { id: string; vendorId: string },
  file: UploadedDocument | undefined,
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
      const vendor = await lockVendorOpen(tx, request.vendorId);
      const locked = await lockRequest(tx, request.id, request.vendorId);
      if (locked.fileCount >= VENDOR_DOC_REQUEST_MAX_FILES) {
        throw new ConflictException(
          `A request holds at most ${VENDOR_DOC_REQUEST_MAX_FILES} files. Ask staff to open a new one.`,
        );
      }
      await limits.assertWithin(
        tx,
        vendor.agencyId,
        'STORAGE_BYTES',
        file.size,
      );
      const version = locked.fileCount + 1;
      const resent = locked.status !== 'REQUESTED';
      await recordStep(tx, {
        requestId: request.id,
        vendorId: request.vendorId,
        current: locked.status,
        from: VENDOR_DOC_REQUEST_UPLOAD_STATUSES,
        notAllowed:
          locked.status === 'SUBMITTED'
            ? 'Your file is already with staff for review.'
            : 'This request is closed; it takes no more files.',
        to: 'SUBMITTED',
        kind: resent ? 'RESUBMITTED' : 'SUBMITTED',
        comment: null,
        fileVersion: version,
        actorId: null,
        data: { fileCount: version },
      });
      await tx.vendorDocumentRequestFile.create({
        data: {
          requestId: request.id,
          version,
          key,
          fileName: storedFileName(
            file.originalname,
            type.extension,
            'document',
          ),
          mimeType: type.mimeType,
          sizeBytes: file.size,
        },
      });
      await notifyFileSent(tx, vendor, locked, resent);
    });
  } catch (error) {
    // A failed clean-up must not hide why the upload was refused.
    await storage.remove(key).catch(() => {
      logger.error('A refused upload could not be removed from storage.');
    });
    throw error;
  }
}

/** One file of a request the caller may already see, opened for streaming. */
export async function openVersion(
  prisma: PrismaService,
  storage: FileStorageService,
  requestId: string,
  fileId: string,
): Promise<StoredFile> {
  const row = await prisma.vendorDocumentRequestFile.findFirst({
    where: { id: fileId, requestId },
    select: { id: true, key: true, fileName: true, mimeType: true },
  });
  if (!row) throw new NotFoundException(FILE_NOT_FOUND);
  const file = await storage.read(row.key);
  if (!file) {
    logger.error(`Document file missing for ${row.id}.`);
    throw new NotFoundException(FILE_NOT_FOUND);
  }
  return {
    stream: file.stream,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: file.size,
  };
}
