import { inAgency } from '../common/agency.js';
import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  canManageEmployeeDocuments,
  canReadEmployeeDocuments,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  type EmployeeDocumentMimeType,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  documentType,
  isDocumentMimeType,
  type UploadedDocument,
} from './document-file.js';
import { DOCUMENT_TOO_LARGE } from './document-upload.interceptor.js';
import type {
  EmployeeDocumentPage,
  EmployeeDocumentResponse,
} from './dto/employee-document.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND_PERSON = 'This person was not found.';
const NOT_FOUND_DOCUMENT = 'This document was not found.';
const NO_ACCESS = "You do not have permission to see this person's documents.";
const NO_WRITE = 'You do not have permission to change documents.';
const NO_FILE = 'Choose a document to upload.';
const EMPTY_FILE = 'The document is empty.';
const WRONG_TYPE = 'The document must be a PDF, JPG or PNG file.';

/** The fields of `EmployeeDocumentResponse`, and nothing else (never the storage key). */
const DOCUMENT_SELECT = {
  id: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeDocumentSelect;

type DocumentRow = Prisma.EmployeeDocumentGetPayload<{
  select: typeof DOCUMENT_SELECT;
}>;

export type DocumentDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: EmployeeDocumentMimeType;
  sizeBytes: number;
};

function toResponse(row: DocumentRow): EmployeeDocumentResponse {
  if (!isDocumentMimeType(row.mimeType)) {
    throw new Error(`Document ${row.id} has an unknown type.`);
  }
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedAt: row.createdAt.toISOString(),
    uploadedBy: row.uploadedBy,
  };
}

/** Upload and archive are for `EMPLOYEE_DOCUMENT_ROLES` only, also when a route forgets `@Roles`. */
function assertMayChange(caller: Caller) {
  if (!canManageEmployeeDocuments(caller.role)) {
    throw new ForbiddenException(NO_WRITE);
  }
}

/**
 * Employee documents (T-408, D-056). Access is decided here by `canReadEmployeeDocuments`: the
 * Owner and Accounts reach every employee's documents (the controller limits upload and archive
 * to them with `@Roles`), anyone else only their own, and for another person's the answer is 403
 * before anything is looked up. Files live on disk through `FileStorageService` (D-023); an
 * archived document keeps its file and row but is hidden and cannot be downloaded.
 */
@Injectable()
export class EmployeeDocumentsService {
  private readonly logger = new Logger(EmployeeDocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** The employee's live documents, newest first. `q` matches the file name. */
  async list(
    caller: Caller,
    employeeId: string,
    query: PaginationQuery,
  ): Promise<EmployeeDocumentPage> {
    await this.assertReadable(caller, employeeId);
    const where: Prisma.EmployeeDocumentWhereInput = {
      employeeId,
      archivedAt: null,
      ...(query.q
        ? { fileName: { contains: query.q, mode: 'insensitive' } }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employeeDocument.findMany({
        where,
        select: DOCUMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.employeeDocument.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Stores a new document for the employee. The uploader is the caller. */
  async upload(
    caller: Caller,
    employeeId: string,
    file: UploadedDocument | undefined,
  ): Promise<EmployeeDocumentResponse> {
    assertMayChange(caller);
    await this.assertReadable(caller, employeeId);
    // The person is checked before the file, as for resumes.
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
      throw new BadRequestException(DOCUMENT_TOO_LARGE);
    }
    const type = documentType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    try {
      // The bytes are counted and the row written in one transaction under the agency lock (T-824, D-732).
      const row = await this.prisma.$transaction(async (tx) => {
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        return tx.employeeDocument.create({
          data: {
            employeeId,
            key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'document',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedById: caller.id,
          },
          select: DOCUMENT_SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      // No row points at the file, so it would be an orphan.
      await this.storage.remove(key);
      throw error;
    }
  }

  /** A live document's file, opened for streaming. */
  async download(
    caller: Caller,
    employeeId: string,
    documentId: string,
  ): Promise<DocumentDownload> {
    await this.assertReadable(caller, employeeId);
    const row = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId, archivedAt: null },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND_DOCUMENT);
    if (!isDocumentMimeType(row.mimeType)) {
      throw new Error(`Document ${row.id} has an unknown type.`);
    }
    const file = await this.storage.read(row.key);
    if (!file) {
      // The row points at a file that is gone (restored DB without the volume, or a manual delete).
      this.logger.error(`Document file missing for document ${row.id}.`);
      throw new NotFoundException(NOT_FOUND_DOCUMENT);
    }
    if (employeeId !== caller.id) {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'EMPLOYEE_DOCUMENT',
        { employeeId },
        row.id,
      );
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  /** Hides a document (archive, never delete); records who and when. The file stays on disk. */
  async archive(
    caller: Caller,
    employeeId: string,
    documentId: string,
  ): Promise<void> {
    assertMayChange(caller);
    await this.assertReadable(caller, employeeId);
    // Guarded on `archivedAt IS NULL`, so a second archive (or a race) finds nothing.
    const { count } = await this.prisma.employeeDocument.updateMany({
      where: { id: documentId, employeeId, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND_DOCUMENT);
  }

  /**
   * 403 when this caller may not see this person's documents, 404 when the person does not exist
   * (any person, archived too: an ex-employee's papers stay with the Owner and Accounts). Access
   * is checked first, so a caller without it learns nothing about who exists.
   */
  private async assertReadable(caller: Caller, employeeId: string) {
    if (!canReadEmployeeDocuments(caller, employeeId)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    // Inside the caller's agency only (T-822, D-600): another agency's person is a 404 here too.
    const person = await this.prisma.user.findFirst({
      where: { id: employeeId, ...inAgency(caller) },
      select: { id: true },
    });
    if (!person) throw new NotFoundException(NOT_FOUND_PERSON);
  }
}
