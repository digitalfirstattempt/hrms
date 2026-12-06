import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  isVendorTicketLive,
  VENDOR_TICKET_EVIDENCE_MAX,
  type VendorTicketStatus,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  PortalTicketResponse,
  StaffTicketStepResponse,
  TicketEvidenceResponse,
  TicketStepResponse,
  VendorTicketResponse,
} from './dto/vendor-ticket.response.js';
import { LimitsService } from '../limits/limits.service.js';

export const TICKET_NOT_FOUND = 'This ticket was not found.';
export const EVIDENCE_NOT_FOUND = 'This evidence file was not found.';
const NO_FILE = 'Choose a file to upload.';
const EMPTY_FILE = 'The file is empty.';
const WRONG_TYPE = 'The file must be a PDF, JPG or PNG.';

const logger = new Logger('VendorTickets');

const EVIDENCE_SELECT = {
  id: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  uploadedById: true,
} satisfies Prisma.VendorTicketEvidenceSelect;

/** Everything a ticket response is made of (T-884). Never the storage key. */
export const TICKET_SELECT = {
  id: true,
  code: true,
  kind: true,
  status: true,
  subject: true,
  description: true,
  createdAt: true,
  resolutionNote: true,
  resolvedAt: true,
  vendor: { select: { id: true, code: true, name: true } },
  candidate: { select: { id: true, code: true, name: true } },
  payout: { select: { id: true, code: true, amountPaise: true } },
  resolvedBy: { select: { id: true, name: true } },
  evidence: {
    select: EVIDENCE_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  changes: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      note: true,
      createdAt: true,
      changedBy: { select: { id: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.VendorTicketSelect;

export type TicketRow = Prisma.VendorTicketGetPayload<{
  select: typeof TICKET_SELECT;
}>;

function evidenceResponse(
  row: TicketRow['evidence'][number],
): TicketEvidenceResponse {
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedAt: row.createdAt.toISOString(),
    byVendor: row.uploadedById === null,
  };
}

function stepResponse(step: TicketRow['changes'][number]): TicketStepResponse {
  return {
    id: step.id,
    fromStatus: step.fromStatus,
    toStatus: step.toStatus,
    note: step.note,
    at: step.createdAt.toISOString(),
    byVendor: step.changedBy === null,
  };
}

export function staffTicketResponse(
  row: TicketRow,
  mayAct: boolean,
): VendorTicketResponse {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    status: row.status,
    subject: row.subject,
    description: row.description,
    vendor: row.vendor,
    candidate: row.candidate,
    payout: row.payout,
    createdAt: row.createdAt.toISOString(),
    resolutionNote: row.resolutionNote,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    evidence: row.evidence.map(evidenceResponse),
    steps: row.changes.map((step): StaffTicketStepResponse => ({
      ...stepResponse(step),
      by: step.changedBy,
    })),
    canAct: mayAct && isVendorTicketLive(row.status),
  };
}

/** The vendor's view: the steps carry no staff name (D-221). */
export function portalTicketResponse(row: TicketRow): PortalTicketResponse {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    status: row.status,
    subject: row.subject,
    description: row.description,
    candidate: row.candidate,
    payout: row.payout,
    createdAt: row.createdAt.toISOString(),
    resolutionNote: row.resolutionNote,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    evidence: row.evidence.map(evidenceResponse),
    steps: row.changes.map(stepResponse),
  };
}

/**
 * Locks the ticket row and returns its status, so a step, a decision and an evidence upload on the
 * same ticket run one after another. 404 when the row is gone.
 */
export async function lockTicket(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<VendorTicketStatus> {
  const [row] = await tx.$queryRaw<{ status: VendorTicketStatus }[]>`
    SELECT "status" FROM "vendor_tickets" WHERE "id" = ${id} FOR UPDATE`;
  if (!row) throw new NotFoundException(TICKET_NOT_FOUND);
  return row.status;
}

/**
 * Stores one evidence file on a ticket the caller may already see (T-884, D-220): type by extension
 * and first bytes, at most 2 MB, at most `VENDOR_TICKET_EVIDENCE_MAX` files, and only while the
 * ticket is live. `uploadedById` is null for the vendor. The file is written first and removed when
 * the row is refused, so no file is left without a row.
 */
export async function addEvidence(
  prisma: PrismaService,
  storage: FileStorageService,
  limits: LimitsService,
  ticketId: string,
  file: UploadedDocument | undefined,
  uploadedById: string | null,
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
      const status = await lockTicket(tx, ticketId);
      if (!isVendorTicketLive(status)) {
        throw new ConflictException(
          'This ticket is closed; it takes no more evidence.',
        );
      }
      const held = await tx.vendorTicketEvidence.count({ where: { ticketId } });
      if (held >= VENDOR_TICKET_EVIDENCE_MAX) {
        throw new ConflictException(
          `A ticket holds at most ${VENDOR_TICKET_EVIDENCE_MAX} files.`,
        );
      }
      const owner = await tx.vendorTicket.findUniqueOrThrow({
        where: { id: ticketId },
        select: { vendor: { select: { agencyId: true } } },
      });
      await limits.assertWithin(
        tx,
        owner.vendor.agencyId,
        'STORAGE_BYTES',
        file.size,
      );
      await tx.vendorTicketEvidence.create({
        data: {
          ticketId,
          key,
          fileName: storedFileName(
            file.originalname,
            type.extension,
            'evidence',
          ),
          mimeType: type.mimeType,
          sizeBytes: file.size,
          uploadedById,
        },
      });
    });
  } catch (error) {
    // A file that cannot be removed is a stray; it must not hide why the upload was refused.
    await storage.remove(key).catch((removeError: unknown) => {
      logger.error(
        `Evidence file was not removed after a refused upload: ${removeError instanceof Error ? removeError.name : 'unknown error'}`,
      );
    });
    throw error;
  }
}

/** One evidence file of a ticket the caller may already see, opened for streaming. */
export async function openEvidence(
  prisma: PrismaService,
  storage: FileStorageService,
  ticketId: string,
  evidenceId: string,
): Promise<StoredFile> {
  const row = await prisma.vendorTicketEvidence.findFirst({
    where: { id: evidenceId, ticketId },
    select: { id: true, key: true, fileName: true, mimeType: true },
  });
  if (!row) throw new NotFoundException(EVIDENCE_NOT_FOUND);
  const file = await storage.read(row.key);
  if (!file) {
    logger.error(`Evidence file missing for ${row.id}.`);
    throw new NotFoundException(EVIDENCE_NOT_FOUND);
  }
  return {
    stream: file.stream,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: file.size,
  };
}
