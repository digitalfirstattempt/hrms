import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { VENDOR_DOC_REQUEST_REJECTED_MESSAGE } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorDocRequestPortalScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { UploadedDocument } from '../employees/document-file.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorDocRequestsQuery } from './dto/vendor-document-request.dto.js';
import type {
  PortalDocRequestPage,
  PortalDocRequestResponse,
} from './dto/vendor-document-request.response.js';
import {
  addVersion,
  openVersion,
  PORTAL_REQUEST_SELECT,
  portalRequestResponse,
  REQUEST_NOT_FOUND,
} from './request-data.js';
import { LimitsService } from '../limits/limits.service.js';

type Vendor = Pick<VendorSession, 'id' | 'verificationStatus'>;

/**
 * The signed-in vendor's own document requests (T-877, F-144, D-333 to D-335), all through `vendorDocRequestPortalScope`
 * with the vendor id from the session. The vendor reads staff's comments, sends a file and resubmits a corrected one;
 * it cannot change a status any other way. The T-846 job gates are untouched: sending documents is how a vendor under
 * review gets approved, so it works in every review state except Rejected.
 */
@Injectable()
export class VendorPortalDocumentRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  /** Open ones first would hide history, so: newest first. */
  async list(
    vendor: Vendor,
    query: ListVendorDocRequestsQuery,
  ): Promise<PortalDocRequestPage> {
    const where: Prisma.VendorDocumentRequestWhereInput = {
      AND: [
        vendorDocRequestPortalScope(vendor.id),
        query.status ? { status: query.status } : {},
      ],
    };
    const rejected = vendor.verificationStatus === 'REJECTED';
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorDocumentRequest.findMany({
            where,
            select: PORTAL_REQUEST_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorDocumentRequest.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => portalRequestResponse(row, rejected)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  get(vendor: Vendor, id: string): Promise<PortalDocRequestResponse> {
    return this.read(vendor, id);
  }

  async upload(
    vendor: Vendor,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<PortalDocRequestResponse> {
    if (vendor.verificationStatus === 'REJECTED') {
      throw new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
    }
    await this.assertOwn(vendor, id);
    await addVersion(
      this.prisma,
      this.storage,
      this.limits,
      { id, vendorId: vendor.id },
      file,
    );
    return this.read(vendor, id);
  }

  async file(vendor: Vendor, id: string, fileId: string): Promise<StoredFile> {
    await this.assertOwn(vendor, id);
    return openVersion(this.prisma, this.storage, id, fileId);
  }

  private async read(
    vendor: Vendor,
    id: string,
  ): Promise<PortalDocRequestResponse> {
    const row = await this.prisma.vendorDocumentRequest.findFirst({
      where: { AND: [{ id }, vendorDocRequestPortalScope(vendor.id)] },
      select: PORTAL_REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException(REQUEST_NOT_FOUND);
    return portalRequestResponse(row, vendor.verificationStatus === 'REJECTED');
  }

  private async assertOwn(vendor: Vendor, id: string): Promise<void> {
    const row = await this.prisma.vendorDocumentRequest.findFirst({
      where: { AND: [{ id }, vendorDocRequestPortalScope(vendor.id)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(REQUEST_NOT_FOUND);
  }
}
