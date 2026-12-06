import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { canManage, EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import { agreementClientScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateClientDocumentDto,
  ListClientDocumentsQuery,
} from './dto/client-document.dto.js';
import type {
  ClientDocumentPage,
  ClientDocumentResponse,
} from './dto/client-document.response.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const DOCUMENT_NOT_FOUND = 'This client document was not found.';
const NO_FILE = 'Choose the document file to upload.';
const EMPTY_FILE = 'The document file is empty.';
const WRONG_TYPE = 'The document must be a PDF, JPG or PNG file.';
const ARCHIVED_HIDDEN =
  'Only the Owner and Managers can see archived client documents.';

const SELECT = {
  id: true,
  kind: true,
  label: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  archivedAt: true,
  uploadedBy: { select: { id: true, name: true } },
  archivedBy: { select: { id: true, name: true } },
} satisfies Prisma.ClientDocumentSelect;

type Row = Prisma.ClientDocumentGetPayload<{ select: typeof SELECT }>;

export type ClientDocumentDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

function toResponse(row: Row): ClientDocumentResponse {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * A client's own papers: PAN, incorporation, address proof, other (T-2346, D-22346). Many files per kind; archived,
 * never deleted. Reads follow the agreement client scope (Owner, Accounts, the client's Manager, a TL of that Manager);
 * writes need the client active and run under its row lock. A download writes a CLIENT_DOCUMENT sensitive read.
 */
@Injectable()
export class ClientDocumentsService {
  private readonly logger = new Logger(ClientDocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Live documents, newest first; archived ones too with `archived=true` (Owner and Manager). */
  async list(
    caller: Caller,
    clientId: string,
    query: ListClientDocumentsQuery,
  ): Promise<ClientDocumentPage> {
    if (query.archived && !canManage(caller.role)) {
      throw new ForbiddenException(ARCHIVED_HIDDEN);
    }
    await this.visibleClient(caller, clientId, false);
    const where: Prisma.ClientDocumentWhereInput = {
      clientId,
      ...(query.archived ? {} : { archivedAt: null }),
      ...(query.kind ? { kind: query.kind } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientDocument.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientDocument.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Adds a document. The file is written first; the row is added under the client's row lock after the storage limit
   * check, and a failed add deletes the file (the pattern of `ClientGstCertificatesService.upload`).
   */
  async upload(
    caller: Caller,
    clientId: string,
    dto: CreateClientDocumentDto,
    file: UploadedDocument | undefined,
  ): Promise<ClientDocumentResponse> {
    await this.visibleClient(caller, clientId, true);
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
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        // The check above ran before the lock; the client may have moved to another manager.
        await this.visibleClient(caller, clientId, true, tx);
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        return tx.clientDocument.create({
          data: {
            clientId,
            kind: dto.kind,
            label: dto.label,
            fileKey: key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'client-document',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedById: caller.id,
          },
          select: SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
  }

  /** One document's file (archived document or client included, so old links keep working). */
  async download(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<ClientDocumentDownload> {
    await this.visibleClient(caller, clientId, false);
    const row = await this.prisma.clientDocument.findFirst({
      where: { id, clientId },
      select: { id: true, fileKey: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(DOCUMENT_NOT_FOUND);
    const file = await this.storage.read(row.fileKey);
    if (!file) {
      this.logger.error(`Client document file missing for ${id}.`);
      throw new NotFoundException(DOCUMENT_NOT_FOUND);
    }
    try {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'CLIENT_DOCUMENT',
        { clientId },
        row.id,
      );
    } catch (error) {
      // The read is refused when it cannot be audited; the opened file must not stay open.
      file.stream.destroy();
      throw error;
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  /** Archives a document (never deletes; the file stays). A second archive is a 404, so the first one stands. */
  async archive(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<ClientDocumentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.visibleClient(caller, clientId, true, tx);
      const { count } = await tx.clientDocument.updateMany({
        where: { id, clientId, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
      if (count === 0) throw new NotFoundException(DOCUMENT_NOT_FOUND);
      return tx.clientDocument.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    });
    return toResponse(row);
  }

  /** 404 unless the client is in scope (and, for writes, not archived). */
  private async visibleClient(
    caller: Caller,
    clientId: string,
    forWrite: boolean,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          agreementClientScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete client document file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
