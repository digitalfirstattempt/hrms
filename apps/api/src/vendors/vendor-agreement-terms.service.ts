import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_AGREEMENT_CHANGED,
  VENDOR_AGREEMENT_DEFAULT_BODY,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  storedFileName,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { isPlatformOperator } from '../common/agency.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { AGREEMENT_MAX_BYTES, agreementType } from './agreement-file.js';
import { AGREEMENT_TOO_LARGE } from './agreement-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findVendorInScope } from './vendor-access.js';
import { notifyAgreementPublished } from './vendor-agreement-notices.js';
import {
  vendorAgreementStatus,
  type VendorAgreementStatus,
} from './vendor-agreement-gate.js';
import type {
  PublishVendorAgreementTermsDto,
  VendorAgreementTermsResponse,
  VendorAgreementTermsVersionPage,
} from './dto/vendor-agreement-terms.dto.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'platformAdmin'>;

/** Publishing tells every active vendor in batches, which a big platform can take past Prisma's 5 s default. */
const PUBLISH_TRANSACTION = { timeout: 60_000, maxWait: 10_000 } as const;

const NO_PDF = 'This agreement version has no PDF.';
const EMPTY_PDF = 'The agreement file is empty.';
const NOT_A_PDF = 'The agreement must be a PDF file.';

const TERM_SELECT = {
  version: true,
  body: true,
  createdAt: true,
  pdfFileName: true,
  pdfSizeBytes: true,
} satisfies Prisma.VendorAgreementTermSelect;

function toResponse(
  row: Prisma.VendorAgreementTermGetPayload<{ select: typeof TERM_SELECT }>,
): VendorAgreementTermsResponse {
  return {
    version: row.version,
    body: row.body,
    publishedAt: row.createdAt.toISOString(),
    pdf:
      row.pdfFileName !== null && row.pdfSizeBytes !== null
        ? { fileName: row.pdfFileName, sizeBytes: row.pdfSizeBytes }
        : null,
  };
}

/**
 * The versioned vendor agreement text (T-1652, D-1701). Anyone who adds vendors reads the version in force; only a
 * platform admin publishes a new one. Rows are never edited, so every version stays readable.
 */
@Injectable()
export class VendorAgreementTermsService {
  private readonly logger = new Logger(VendorAgreementTermsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
  ) {}

  /** The version in force, read through `db` so the wizard's submit can read it inside its transaction. */
  async current(
    db: Pick<Prisma.TransactionClient, 'vendorAgreementTerm'> = this.prisma,
  ): Promise<VendorAgreementTermsResponse> {
    const row = await db.vendorAgreementTerm.findFirst({
      orderBy: { version: 'desc' },
      select: TERM_SELECT,
    });
    if (!row) {
      return {
        version: VENDOR_AGREEMENT_DEFAULT_VERSION,
        body: VENDOR_AGREEMENT_DEFAULT_BODY,
        publishedAt: null,
        pdf: null,
      };
    }
    return toResponse(row);
  }

  /**
   * Every published version, newest first (T-2106): text, PDF, who published it and when, and how many vendors accepted
   * exactly that version. Platform admin only (403 before any query), like publishing. The built-in first version has
   * no row and is not listed.
   */
  async versions(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<VendorAgreementTermsVersionPage> {
    if (!isPlatformOperator(caller)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorAgreementTerm.findMany({
        orderBy: { version: 'desc' },
        ...pageArgs(query),
        select: { ...TERM_SELECT, createdBy: { select: PERSON_SELECT } },
      }),
      this.prisma.vendorAgreementTerm.count(),
    ]);
    const counts = await this.prisma.vendorAgreementAcceptance.groupBy({
      by: ['version'],
      where: { version: { in: rows.map((r) => r.version) } },
      orderBy: { version: 'asc' },
      _count: { _all: true },
    });
    return {
      items: rows.map((row) => {
        const { publishedAt, ...rest } = toResponse(row);
        return {
          ...rest,
          publishedAt: publishedAt ?? row.createdAt.toISOString(),
          publishedBy: row.createdBy,
          acceptedCount:
            counts.find((c) => c.version === row.version)?._count._all ?? 0,
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Publishes the next version (T-1652, D-1701), with its PDF when one is sent (T-2066, D-2202). The file is checked
   * (not empty, at most 2 MB, a real PDF by name and first bytes) and stored before the row; it is removed when the
   * row is not written. A version and its file never change after. Every active vendor of every agency is told in the
   * same transaction (`notifyAgreementPublished`, T-2201, D-22201).
   */
  async publish(
    caller: Caller,
    dto: PublishVendorAgreementTermsDto,
    file?: UploadedResume,
  ): Promise<VendorAgreementTermsResponse> {
    if (!isPlatformOperator(caller)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const pdf = file ? await this.storePdf(file) : null;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // One publisher at a time, so two requests never take the same version.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('vendor-agreement-terms'))`;
        const { version } = await this.current(tx);
        const row = await tx.vendorAgreementTerm.create({
          data: {
            version: version + 1,
            body: dto.body,
            createdById: caller.id,
            ...pdf,
          },
          select: TERM_SELECT,
        });
        // Every active vendor is told in the same transaction, so a version is never in force untold (T-2201).
        await notifyAgreementPublished(tx, row.version);
        return row;
      }, PUBLISH_TRANSACTION);
      return toResponse(created);
    } catch (error) {
      if (pdf) await this.removeQuietly(pdf.pdfKey);
      throw error;
    }
  }

  private async storePdf(file: UploadedResume) {
    if (file.size === 0) throw new BadRequestException(EMPTY_PDF);
    if (file.size > AGREEMENT_MAX_BYTES) {
      throw new BadRequestException(AGREEMENT_TOO_LARGE);
    }
    const type = agreementType(file);
    if (!type) throw new BadRequestException(NOT_A_PDF);
    const pdfKey = this.storage.newKey(type.extension);
    await this.storage.write(pdfKey, file.buffer);
    return {
      pdfKey,
      pdfFileName: storedFileName(
        file.originalname,
        type.extension,
        'vendor-agreement',
      ),
      pdfMimeType: type.mimeType,
      pdfSizeBytes: file.size,
    };
  }

  /**
   * The PDF of the version in force (T-2066, D-2202), for whoever may read the agreement: staff who add vendors, the
   * vendor's main login, and a vendor on an open registration link or page. 404 when the version has none.
   */
  async currentPdf(): Promise<StoredFile> {
    const row = await this.prisma.vendorAgreementTerm.findFirst({
      orderBy: { version: 'desc' },
      select: { pdfKey: true, pdfFileName: true, pdfMimeType: true },
    });
    if (!row?.pdfKey || !row.pdfFileName || !row.pdfMimeType) {
      throw new NotFoundException(NO_PDF);
    }
    const file = await this.storage.read(row.pdfKey);
    if (!file) {
      this.logger.error('Vendor agreement PDF file is missing.');
      throw new NotFoundException(NO_PDF);
    }
    return {
      stream: file.stream,
      fileName: row.pdfFileName,
      mimeType: row.pdfMimeType,
      sizeBytes: file.size,
    };
  }

  /** Where one vendor stands on the version in force (T-1717, D-1710). */
  async status(
    caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
    vendorId: string,
  ): Promise<VendorAgreementStatus> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    return vendorAgreementStatus(this.prisma, vendorId);
  }

  /**
   * The vendor accepts the version in force on its own registration form (T-1702, D-2201, Excel Vendor Agreement step 5),
   * inside the transaction that writes the vendor. It has no login yet, so the row keeps the contact's name and email
   * as they were sent. 409 when the version is not the one in force.
   */
  async acceptAtRegistration(
    tx: Prisma.TransactionClient,
    vendorId: string,
    version: number,
    acceptedByName: string,
    now = new Date(),
  ): Promise<void> {
    const agreement = await this.current(tx);
    if (agreement.version !== version) {
      throw new ConflictException(VENDOR_AGREEMENT_CHANGED);
    }
    await tx.vendorAgreementAcceptance.create({
      data: {
        vendorId,
        version,
        bodySnapshot: agreement.body,
        acceptanceMethod: 'SELF_REGISTRATION',
        acceptedByName,
        acceptedAt: now,
      },
    });
  }

  /**
   * The vendor accepts the version in force itself (T-1718, D-1718). `vendor` is the signed-in portal login; only a
   * main login may accept, and the row keeps who (the login's id, name and email) and when. The version must be the
   * one in force when the row is written (409 otherwise); a vendor that already accepted it is a no-op. No staff
   * route writes this row.
   */
  async acceptAsVendor(
    vendor: Pick<
      VendorSession,
      'id' | 'userId' | 'isMain' | 'contactName' | 'email'
    >,
    version: number,
    now = new Date(),
  ): Promise<VendorAgreementStatus> {
    if (!vendor.isMain) {
      throw new ForbiddenException(
        'Only the main vendor login can accept the agreement.',
      );
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const agreement = await this.current(tx);
        if (agreement.version !== version) {
          throw new ConflictException(VENDOR_AGREEMENT_CHANGED);
        }
        const existing = await tx.vendorAgreementAcceptance.findUnique({
          where: { vendorId_version: { vendorId: vendor.id, version } },
          select: { id: true },
        });
        if (!existing) {
          await tx.vendorAgreementAcceptance.create({
            data: {
              vendorId: vendor.id,
              version,
              bodySnapshot: agreement.body,
              acceptanceMethod: 'VENDOR_PORTAL',
              acceptedByVendorUserId: vendor.userId,
              acceptedByName: `${vendor.contactName} <${vendor.email}>`,
              acceptedAt: now,
            },
          });
        }
        return vendorAgreementStatus(tx, vendor.id);
      });
    } catch (error) {
      // A parallel accept of the same version won the unique key: the vendor has accepted, so this is the no-op.
      if (!isUniqueViolation(error)) throw error;
      return vendorAgreementStatus(this.prisma, vendor.id);
    }
  }

  /** Best effort: a failed cleanup must never hide the error that caused it. */
  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete agreement PDF ${key}: ${(error as Error).message}`,
      );
    }
  }
}
