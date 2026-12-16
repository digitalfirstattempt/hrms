import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  storedFileName,
  type UploadedResume,
} from '../candidates/resume-file.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  agreementType,
  AGREEMENT_MAX_BYTES,
  isAgreementMimeType,
  type AgreementMimeType,
} from './agreement-file.js';
import { AGREEMENT_TOO_LARGE } from './agreement-upload.interceptor.js';
import type { VendorAgreementFileResponse } from './dto/vendor-agreement-version.response.js';
import { findVendorInScope } from './vendor-access.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const VERSION_NOT_FOUND = 'This agreement version was not found.';
const NO_PDF = 'This version has no signed PDF yet.';
const NO_FILE = 'Choose the signed agreement to upload.';
const EMPTY_FILE = 'The agreement file is empty.';
const WRONG_TYPE = 'The agreement must be a PDF file.';
const VOIDED = 'A voided version cannot take a signed PDF.';

export type VersionPdfDownload = {
  stream: import('node:fs').ReadStream;
  fileName: string;
  mimeType: AgreementMimeType;
  sizeBytes: number;
};

/**
 * The signed PDF of one commercial agreement version (T-1006, F-114, D-961). Terms never change, the file may be
 * replaced. Written through `FileStorageService` under the resume rules (D-023), like the vendor's single agreement
 * (T-704). The vendor is found with `vendorScope` first (404 outside), then the version inside that vendor.
 */
@Injectable()
export class VendorAgreementFileService {
  private readonly logger = new Logger(VendorAgreementFileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async upload(
    caller: Caller,
    vendorId: string,
    agreementId: string,
    file: UploadedResume | undefined,
  ): Promise<VendorAgreementFileResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    const found = await this.prisma.vendorCommercialAgreement.findFirst({
      where: { id: agreementId, vendorId },
      select: { voidedAt: true },
    });
    if (!found) throw new NotFoundException(VERSION_NOT_FOUND);
    if (found.voidedAt) throw new BadRequestException(VOIDED);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > AGREEMENT_MAX_BYTES) {
      throw new BadRequestException(AGREEMENT_TOO_LARGE);
    }
    const type = agreementType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    const pdf = {
      pdfKey: key,
      pdfFileName: storedFileName(
        file.originalname,
        type.extension,
        'agreement',
      ),
      pdfMimeType: type.mimeType,
      pdfSizeBytes: file.size,
      pdfUploadedAt: new Date(),
    };
    let oldKey: string | null;
    try {
      oldKey = await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<
          {
            pdfKey: string | null;
            pdfSizeBytes: number | null;
            voidedAt: Date | null;
          }[]
        >`
          SELECT "pdfKey", "pdfSizeBytes", "voidedAt" FROM "vendor_commercial_agreements"
          WHERE "id" = ${agreementId} AND "vendorId" = ${vendorId}
          FOR UPDATE`;
        if (!locked) throw new NotFoundException(VERSION_NOT_FOUND);
        if (locked.voidedAt) throw new BadRequestException(VOIDED);
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size - (locked.pdfSizeBytes ?? 0),
        );
        await tx.vendorCommercialAgreement.update({
          where: { id: agreementId },
          data: pdf,
        });
        return locked.pdfKey;
      });
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
    if (oldKey) await this.removeQuietly(oldKey);
    return {
      fileName: pdf.pdfFileName,
      sizeBytes: pdf.pdfSizeBytes,
      uploadedAt: pdf.pdfUploadedAt.toISOString(),
    };
  }

  /** The staff download: vendor in scope (archived too), version of that vendor. */
  async download(
    caller: Caller,
    vendorId: string,
    agreementId: string,
  ): Promise<VersionPdfDownload> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const row = await this.prisma.vendorCommercialAgreement.findFirst({
      where: { id: agreementId, vendorId },
      select: { pdfKey: true, pdfFileName: true, pdfMimeType: true },
    });
    if (!row) throw new NotFoundException(VERSION_NOT_FOUND);
    const file = await this.open(row);
    // A vendor agreement version opened by staff (T-2211f, D-22211f); the vendor's own portal download is not logged.
    try {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'VENDOR_AGREEMENT',
        { vendorId },
        agreementId,
      );
    } catch (error) {
      // The file is open but will not be served: close it so the descriptor is not held.
      file.stream.destroy();
      throw error;
    }
    return file;
  }

  /** Opens a stored PDF; shared with the vendor portal's download, which finds the row through its own scope. */
  async open(row: {
    pdfKey: string | null;
    pdfFileName: string | null;
    pdfMimeType: string | null;
  }): Promise<VersionPdfDownload> {
    const { pdfKey, pdfFileName, pdfMimeType } = row;
    if (!pdfKey || !pdfFileName || !pdfMimeType) {
      throw new NotFoundException(NO_PDF);
    }
    if (!isAgreementMimeType(pdfMimeType)) {
      throw new Error('An agreement version has an unknown file type.');
    }
    const file = await this.storage.read(pdfKey);
    if (!file) {
      this.logger.error('Agreement version PDF file is missing.');
      throw new NotFoundException(NO_PDF);
    }
    return {
      stream: file.stream,
      fileName: pdfFileName,
      mimeType: pdfMimeType,
      sizeBytes: file.size,
    };
  }

  /** Best effort: a failed cleanup must never hide the error that caused it. */
  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete replaced agreement PDF ${key}: ${(error as Error).message}`,
      );
    }
  }
}
