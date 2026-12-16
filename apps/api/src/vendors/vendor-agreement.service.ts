import type { ReadStream } from 'node:fs';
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
import { vendorScope } from '../common/data-scope.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  agreementType,
  AGREEMENT_MAX_BYTES,
  isAgreementMimeType,
  type AgreementMimeType,
} from './agreement-file.js';
import { VendorDocumentsService } from './vendor-documents.service.js';
import { AGREEMENT_TOO_LARGE } from './agreement-upload.interceptor.js';
import type { VendorAgreementResponse } from './dto/vendor.response.js';
import { LimitsService } from '../limits/limits.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This vendor was not found.';
const NO_AGREEMENT = 'This vendor has no agreement yet.';
const NO_FILE = 'Choose the signed agreement to upload.';
const EMPTY_FILE = 'The agreement file is empty.';
const WRONG_TYPE = 'The agreement must be a PDF file.';

export type AgreementDownload = {
  stream: ReadStream;
  fileName: string;
  mimeType: AgreementMimeType;
  sizeBytes: number;
};

/**
 * A vendor's signed agreement (T-704, D-050): one PDF on the vendor row, written through
 * `FileStorageService` under the resume rules (D-023). Upload needs an active vendor in the
 * caller's scope (the route allows Owner and Manager); download needs a vendor in scope, archived
 * or not (Owner, Manager and Accounts). Out of scope is 404, before the file is looked at.
 */
@Injectable()
export class VendorAgreementService {
  private readonly logger = new Logger(VendorAgreementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly documents: VendorDocumentsService,
    private readonly limits: LimitsService,
  ) {}

  /**
   * Stores the agreement, replacing the one there (copy of `CandidatesService.uploadResume`): the
   * new file is written first, the row is switched under a row lock, then the old file goes. A
   * failed switch deletes the new file, so no row points at a missing file.
   */
  async upload(
    caller: Caller,
    id: string,
    file: UploadedResume | undefined,
  ): Promise<VendorAgreementResponse> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, vendorScope(caller)] },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);

    if (!file) throw new BadRequestException(NO_FILE);
    if (file.size === 0) throw new BadRequestException(EMPTY_FILE);
    if (file.size > AGREEMENT_MAX_BYTES) {
      throw new BadRequestException(AGREEMENT_TOO_LARGE);
    }
    const type = agreementType(file);
    if (!type) throw new BadRequestException(WRONG_TYPE);

    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    const agreement = {
      agreementKey: key,
      agreementFileName: storedFileName(
        file.originalname,
        type.extension,
        'agreement',
      ),
      agreementMimeType: type.mimeType,
      agreementSizeBytes: file.size,
      agreementUploadedAt: new Date(),
    };
    let oldKey: string | null;
    try {
      oldKey = await this.prisma.$transaction(async (tx) => {
        // Row lock: Prisma can't express FOR UPDATE. Two uploads at once would otherwise both
        // read the same old key, and one new file would be left with no row.
        const [locked] = await tx.$queryRaw<
          { agreementKey: string | null; agreementSizeBytes: number | null }[]
        >`
          SELECT "agreementKey", "agreementSizeBytes" FROM "vendors"
          WHERE "id" = ${id} AND "archivedAt" IS NULL
          FOR UPDATE`;
        if (!locked) throw new NotFoundException(NOT_FOUND);
        // Only the growth over the file this one replaces counts (T-1572, D-836).
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size - (locked.agreementSizeBytes ?? 0),
        );
        await tx.vendor.update({ where: { id }, data: agreement });
        // A new file is a change the agreement document must be re-verified for (T-885, D-250).
        await this.documents.flagChanged(
          tx,
          id,
          'AGREEMENT',
          caller.id,
          `New file ${agreement.agreementFileName} uploaded.`,
        );
        return locked.agreementKey;
      });
    } catch (error) {
      await this.removeReplaced(key);
      throw error;
    }
    if (oldKey) await this.removeReplaced(oldKey);
    return {
      fileName: agreement.agreementFileName,
      mimeType: agreement.agreementMimeType,
      sizeBytes: agreement.agreementSizeBytes,
      uploadedAt: agreement.agreementUploadedAt.toISOString(),
    };
  }

  /** The vendor's current agreement, opened for streaming. */
  async download(caller: Caller, id: string): Promise<AgreementDownload> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, vendorScope(caller)] },
      select: {
        agreementKey: true,
        agreementFileName: true,
        agreementMimeType: true,
      },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    const { agreementKey, agreementFileName, agreementMimeType } = vendor;
    if (!agreementKey || !agreementFileName || !agreementMimeType) {
      throw new NotFoundException(NO_AGREEMENT);
    }
    if (!isAgreementMimeType(agreementMimeType)) {
      throw new Error(`Vendor ${id} has an unknown agreement type.`);
    }
    const file = await this.storage.read(agreementKey);
    if (!file) {
      // The row points at a file that is gone (restored DB without the volume, or a manual delete).
      this.logger.error(`Agreement file missing for vendor ${id}.`);
      throw new NotFoundException(NO_AGREEMENT);
    }
    // The vendor's signed agreement opened by staff (T-2211f, D-22211f): no version, so no `recordId`.
    try {
      await recordSensitiveRead(this.prisma, caller.id, 'VENDOR_AGREEMENT', {
        vendorId: id,
      });
    } catch (error) {
      file.stream.destroy();
      throw error;
    }
    return {
      stream: file.stream,
      fileName: agreementFileName,
      mimeType: agreementMimeType,
      sizeBytes: file.size,
    };
  }

  private async removeReplaced(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete replaced agreement ${key}: ${(error as Error).message}`,
      );
    }
  }
}
