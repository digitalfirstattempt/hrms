import type { ReadStream } from 'node:fs';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import { agreementClientScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientGstCertificatePage,
  ClientGstCertificateResponse,
} from './dto/client-gst-certificate.response.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Largest Prisma `Int`: a version number above it can have no row. */
const MAX_VERSION = 2_147_483_647;
const VERSION_NOT_FOUND = 'This version of the GST certificate was not found.';
const NO_FILE = 'Choose the GST certificate file to upload.';
const EMPTY_FILE = 'The GST certificate file is empty.';
const WRONG_TYPE = 'The GST certificate must be a PDF, JPG or PNG file.';

const SELECT = {
  id: true,
  version: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedAt: true,
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.ClientGstCertificateSelect;

type Row = Prisma.ClientGstCertificateGetPayload<{ select: typeof SELECT }>;

export type ClientGstCertificateDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

function toResponse(row: Row): ClientGstCertificateResponse {
  return { ...row, uploadedAt: row.uploadedAt.toISOString() };
}

/**
 * A client's GST certificate files (T-1701, D-2131), versioned like agreement files (D-226): an
 * upload is the next version and older ones stay. Reads follow the agreement client scope (Owner,
 * Accounts, the client's Manager, a TL of that Manager); writes need the client active.
 */
@Injectable()
export class ClientGstCertificatesService {
  private readonly logger = new Logger(ClientGstCertificatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Every file, newest first. */
  async list(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientGstCertificatePage> {
    await this.visibleClient(caller, clientId, false);
    const where: Prisma.ClientGstCertificateWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientGstCertificate.findMany({
        where,
        select: SELECT,
        orderBy: { version: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.clientGstCertificate.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Adds a file as the next version. The file is written first; the row is added under the
   * client's row lock (so two uploads get two numbers), and a failed add deletes the file
   * (the pattern of `ClientAgreementsService.addVersion`).
   */
  async upload(
    caller: Caller,
    clientId: string,
    file: UploadedDocument | undefined,
  ): Promise<ClientGstCertificateResponse> {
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
        const last = await tx.clientGstCertificate.aggregate({
          where: { clientId },
          _max: { version: true },
        });
        return tx.clientGstCertificate.create({
          data: {
            clientId,
            version: (last._max.version ?? 0) + 1,
            fileKey: key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'gst-certificate',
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

  /** One version's file (archived client included, so old links keep working). */
  async download(
    caller: Caller,
    clientId: string,
    version: number,
  ): Promise<ClientGstCertificateDownload> {
    if (version < 1 || version > MAX_VERSION) {
      throw new NotFoundException(VERSION_NOT_FOUND);
    }
    await this.visibleClient(caller, clientId, false);
    const row = await this.prisma.clientGstCertificate.findUnique({
      where: { clientId_version: { clientId, version } },
      select: { fileKey: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(VERSION_NOT_FOUND);
    const file = await this.storage.read(row.fileKey);
    if (!file) {
      this.logger.error(
        `GST certificate file missing for client ${clientId} version ${version}.`,
      );
      throw new NotFoundException(VERSION_NOT_FOUND);
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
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
        `Could not delete GST certificate file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
