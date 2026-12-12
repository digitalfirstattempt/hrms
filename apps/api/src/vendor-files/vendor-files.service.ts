import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  canWorkVendorDocRequests,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_DOC_REQUEST_READ_ROLES,
  VENDOR_DOCUMENT_OTHERS_MAX,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { storedFileName } from '../candidates/resume-file.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import type { StoredFile } from '../common/stored-file-download.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  findVendorInScope,
  VENDOR_NOT_FOUND,
} from '../vendors/vendor-access.js';
import type {
  CreateVendorFileDto,
  ListVendorFilesQuery,
} from './dto/vendor-file.dto.js';
import type {
  VendorAllDocumentsResponse,
  VendorDocumentRow,
  VendorFilePage,
  VendorFileResponse,
} from './dto/vendor-file.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Vendor = Pick<VendorSession, 'id' | 'userId' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

export const FILE_NOT_FOUND = 'This vendor file was not found.';
export const NO_FILE = 'Choose the document file to upload.';
export const EMPTY_FILE = 'The document file is empty.';
export const WRONG_TYPE = 'The document must be a PDF, JPG or PNG file.';
export const NO_PERMISSION = 'You do not have permission to do this.';
export const ARCHIVED_HIDDEN =
  'Only the Owner and Managers can see archived vendor files.';

export const NO_SIGNED_AGREEMENT = 'There is no signed agreement on file.';

/** The signed agreement's details an "All documents" row needs. */
const SIGNED_AGREEMENT_SELECT = {
  agreementFileName: true,
  agreementSizeBytes: true,
  agreementUploadedAt: true,
} satisfies Prisma.VendorSelect;

/** The uploader of a portal upload, as staff and the vendor read it; a staff upload names the person for staff only. */
const VENDOR_LABEL = 'Vendor';
const STAFF_LABEL = 'Staff';
const YOU_LABEL = 'You';

const SELECT = {
  id: true,
  kind: true,
  title: true,
  note: true,
  expiresOn: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  archivedAt: true,
  uploadedByVendorUserId: true,
  uploadedBy: { select: { name: true } },
} satisfies Prisma.VendorFileSelect;

type Row = Prisma.VendorFileGetPayload<{ select: typeof SELECT }>;

/** Who reads a row: staff see the staff member's name and every note; the vendor sees "Staff" and only its own notes. */
type Viewer = 'STAFF' | 'VENDOR';

function toResponse(row: Row, viewer: Viewer): VendorFileResponse {
  const byVendor = row.uploadedByVendorUserId !== null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    note: viewer === 'VENDOR' && !byVendor ? null : row.note,
    expiresOn: fromDbDate(row.expiresOn),
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    uploadedBy: uploaderLabel(row, viewer),
    byVendor,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

function uploaderLabel(row: Row, viewer: Viewer): string {
  if (row.uploadedByVendorUserId !== null) {
    return viewer === 'VENDOR' ? YOU_LABEL : VENDOR_LABEL;
  }
  return viewer === 'VENDOR'
    ? STAFF_LABEL
    : (row.uploadedBy?.name ?? STAFF_LABEL);
}

/**
 * Files kept on a vendor (T-2461, D-22461): staff (Owner, Manager) and the vendor's main login upload them unasked;
 * staff archive them (never delete). Staff reads follow `vendorScope` through `findVendorInScope` (404 outside it); the
 * portal is bound to the session's vendor. A write locks the vendor row, checks the storage limit and writes one
 * `vendor_file_events` row. A staff download writes a VENDOR_DOCUMENT sensitive read; the vendor opening its own file
 * does not. `allDocuments` merges this table's page with the other sources of a vendor's files (bounded).
 */
@Injectable()
export class VendorFilesService {
  private readonly logger = new Logger(VendorFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  // ---- staff ----

  /** Live files, newest first; archived ones too with `archived=true` (Owner and Manager). */
  async list(
    caller: Caller,
    vendorId: string,
    query: ListVendorFilesQuery,
  ): Promise<VendorFilePage> {
    this.assertRead(caller, query);
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const { rows, total } = await this.page(vendorId, query, !query.archived);
    return {
      items: rows.map((row) => toResponse(row, 'STAFF')),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Adds a file for a live vendor in scope (Owner and Manager). */
  async upload(
    caller: Caller,
    vendorId: string,
    dto: CreateVendorFileDto,
    file: UploadedDocument | undefined,
  ): Promise<VendorFileResponse> {
    this.assertWrite(caller);
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    const row = await this.store(vendorId, dto, file, { userId: caller.id });
    return toResponse(row, 'STAFF');
  }

  /** One file (archived included, so old links keep working); writes the sensitive read. */
  async download(
    caller: Caller,
    vendorId: string,
    fileId: string,
  ): Promise<StoredFile> {
    this.assertRead(caller);
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const file = await this.open(vendorId, fileId, false);
    try {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'VENDOR_DOCUMENT',
        { vendorId },
        fileId,
      );
    } catch (error) {
      // The read is refused when it cannot be audited; the opened file must not stay open.
      file.stream.destroy();
      throw error;
    }
    return file;
  }

  /** Archives a file (the file stays). A second archive is a 404, so the first one stands. */
  async archive(
    caller: Caller,
    vendorId: string,
    fileId: string,
  ): Promise<VendorFileResponse> {
    this.assertWrite(caller);
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, true);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockVendor(tx, vendorId);
      const { count } = await tx.vendorFile.updateMany({
        where: { id: fileId, vendorId, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
      if (count === 0) throw new NotFoundException(FILE_NOT_FOUND);
      await tx.vendorFileEvent.create({
        data: { fileId, vendorId, kind: 'ARCHIVED', actorId: caller.id },
      });
      return tx.vendorFile.findUniqueOrThrow({
        where: { id: fileId },
        select: SELECT,
      });
    });
    return toResponse(row, 'STAFF');
  }

  /**
   * Every file the vendor has, for staff: the `vendor_files` page plus the latest file of each document request
   * (registration KYC included), the signed agreement and the agreement version PDFs.
   */
  async allDocuments(
    caller: Caller,
    vendorId: string,
    query: ListVendorFilesQuery,
  ): Promise<VendorAllDocumentsResponse> {
    this.assertRead(caller, query);
    const vendor = await findVendorInScope(
      this.prisma,
      caller,
      vendorId,
      { id: true, ...SIGNED_AGREEMENT_SELECT },
      false,
    );
    const { rows, total } = await this.page(vendorId, query, !query.archived);
    const requests = await this.requestRows(vendorId, 'STAFF');
    const versions = await this.agreementVersionRows(vendorId);
    const others = [
      ...requests.rows,
      ...versions.rows,
      ...signedAgreementRow(vendorId, vendor, `/vendors/${vendorId}/agreement`),
    ];
    return {
      files: {
        items: rows.map((row) =>
          fileRow(
            row,
            'STAFF',
            `/vendors/${vendorId}/files/${row.id}/download`,
          ),
        ),
        total,
        page: query.page,
        pageSize: query.pageSize,
      },
      others: sortNewestFirst(others),
      othersTruncated: requests.truncated || versions.truncated,
    };
  }

  // ---- portal (the signed-in vendor's main login) ----

  /** The vendor's live files, staff uploads included; archived ones stay hidden. */
  async portalList(
    vendor: Vendor,
    query: ListVendorFilesQuery,
  ): Promise<VendorFilePage> {
    if (query.archived) throw new ForbiddenException(ARCHIVED_HIDDEN);
    const { rows, total } = await this.page(vendor.id, query, true);
    return {
      items: rows.map((row) => toResponse(row, 'VENDOR')),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The vendor uploads a file unasked. */
  async portalUpload(
    vendor: Vendor,
    dto: CreateVendorFileDto,
    file: UploadedDocument | undefined,
  ): Promise<VendorFileResponse> {
    const row = await this.store(vendor.id, dto, file, {
      vendorUserId: vendor.userId,
    });
    return toResponse(row, 'VENDOR');
  }

  /** One of the vendor's own live files. No sensitive read: the vendor reads its own paper. */
  portalDownload(vendor: Vendor, fileId: string): Promise<StoredFile> {
    return this.open(vendor.id, fileId, true);
  }

  /** The portal's "All documents": its live files, the latest file of each of its document requests and its signed agreement. */
  async portalAllDocuments(
    vendor: Vendor,
    query: ListVendorFilesQuery,
  ): Promise<VendorAllDocumentsResponse> {
    if (query.archived) throw new ForbiddenException(ARCHIVED_HIDDEN);
    const { rows, total } = await this.page(vendor.id, query, true);
    const requests = await this.requestRows(vendor.id, 'VENDOR');
    const agreement = await this.prisma.vendor.findFirst({
      where: { id: vendor.id, archivedAt: null },
      select: SIGNED_AGREEMENT_SELECT,
    });
    return {
      files: {
        items: rows.map((row) =>
          fileRow(row, 'VENDOR', `/vendor-portal/files/${row.id}/download`),
        ),
        total,
        page: query.page,
        pageSize: query.pageSize,
      },
      others: sortNewestFirst([
        ...requests.rows,
        ...(agreement
          ? signedAgreementRow(
              vendor.id,
              agreement,
              '/vendor-portal/files/agreement',
            )
          : []),
      ]),
      othersTruncated: requests.truncated,
    };
  }

  /**
   * The vendor's own signed agreement (the file staff uploaded on the vendor, T-704). No sensitive read: the vendor
   * reads its own paper. 404 when the vendor has none or the stored file is gone.
   */
  async portalAgreement(vendor: Vendor): Promise<StoredFile> {
    const row = await this.prisma.vendor.findFirst({
      where: { id: vendor.id, archivedAt: null },
      select: {
        agreementKey: true,
        agreementFileName: true,
        agreementMimeType: true,
      },
    });
    if (
      !row?.agreementKey ||
      !row.agreementFileName ||
      !row.agreementMimeType
    ) {
      throw new NotFoundException(NO_SIGNED_AGREEMENT);
    }
    const file = await this.storage.read(row.agreementKey);
    if (!file) {
      this.logger.error(`Agreement file missing for vendor ${vendor.id}.`);
      throw new NotFoundException(NO_SIGNED_AGREEMENT);
    }
    return {
      stream: file.stream,
      fileName: row.agreementFileName,
      mimeType: row.agreementMimeType,
      sizeBytes: file.size,
    };
  }

  // ---- shared ----

  private assertRead(caller: Caller, query?: ListVendorFilesQuery) {
    if (!VENDOR_DOC_REQUEST_READ_ROLES.some((r) => r === caller.role)) {
      throw new ForbiddenException(NO_PERMISSION);
    }
    if (query?.archived && !canWorkVendorDocRequests(caller.role)) {
      throw new ForbiddenException(ARCHIVED_HIDDEN);
    }
  }

  private assertWrite(caller: Caller) {
    if (!canWorkVendorDocRequests(caller.role)) {
      throw new ForbiddenException(NO_PERMISSION);
    }
  }

  private async page(
    vendorId: string,
    query: ListVendorFilesQuery,
    liveOnly: boolean,
  ): Promise<{ rows: Row[]; total: number }> {
    const where: Prisma.VendorFileWhereInput = {
      vendorId,
      ...(liveOnly ? { archivedAt: null } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorFile.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorFile.count({ where }),
    ]);
    return { rows, total };
  }

  /**
   * Checks and writes the file, then adds the row and its `UPLOADED` event under the vendor's row lock after the storage
   * limit check. A refused row removes the written file, so no file is left without a row.
   */
  private async store(
    vendorId: string,
    dto: CreateVendorFileDto,
    file: UploadedDocument | undefined,
    by: { userId: string } | { vendorUserId: string },
  ): Promise<Row> {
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
      return await this.prisma.$transaction(async (tx) => {
        const { agencyId } = await lockVendor(tx, vendorId);
        await this.limits.assertWithin(
          tx,
          agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        const staff = 'userId' in by;
        const row = await tx.vendorFile.create({
          data: {
            agencyId,
            vendorId,
            kind: dto.kind,
            title: dto.title,
            note: dto.note ?? null,
            expiresOn: toDbDate(dto.expiresOn ?? null),
            fileKey: key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'vendor-document',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedByUserId: staff ? by.userId : null,
            uploadedByVendorUserId: staff ? null : by.vendorUserId,
          },
          select: SELECT,
        });
        await tx.vendorFileEvent.create({
          data: {
            fileId: row.id,
            vendorId,
            kind: 'UPLOADED',
            actorId: staff ? by.userId : null,
            vendorUserId: staff ? null : by.vendorUserId,
          },
        });
        return row;
      });
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
  }

  private async open(
    vendorId: string,
    fileId: string,
    liveOnly: boolean,
  ): Promise<StoredFile> {
    const row = await this.prisma.vendorFile.findFirst({
      where: {
        id: fileId,
        vendorId,
        ...(liveOnly ? { archivedAt: null } : {}),
      },
      select: { id: true, fileKey: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(FILE_NOT_FOUND);
    const file = await this.storage.read(row.fileKey);
    if (!file) {
      this.logger.error(`Vendor file missing for ${row.id}.`);
      throw new NotFoundException(FILE_NOT_FOUND);
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  /** The latest file of each request that has one (cancelled ones left out), newest requests first, bounded. */
  private async requestRows(
    vendorId: string,
    viewer: Viewer,
  ): Promise<{ rows: VendorDocumentRow[]; truncated: boolean }> {
    const requests = await this.prisma.vendorDocumentRequest.findMany({
      where: { vendorId, fileCount: { gt: 0 }, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        kind: true,
        label: true,
        files: {
          select: {
            id: true,
            fileName: true,
            sizeBytes: true,
            createdAt: true,
          },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: VENDOR_DOCUMENT_OTHERS_MAX + 1,
    });
    const rows = requests
      .slice(0, VENDOR_DOCUMENT_OTHERS_MAX)
      .flatMap((request) =>
        request.files.map((file): VendorDocumentRow => ({
          source: 'REQUEST',
          id: file.id,
          requestId: request.id,
          agreementId: null,
          kind: request.kind,
          title: request.label,
          fileName: file.fileName,
          sizeBytes: file.sizeBytes,
          uploadedAt: file.createdAt.toISOString(),
          uploadedBy: viewer === 'VENDOR' ? YOU_LABEL : VENDOR_LABEL,
          expiresOn: null,
          archivedAt: null,
          downloadUrl:
            viewer === 'VENDOR'
              ? `/vendor-portal/document-requests/${request.id}/files/${file.id}`
              : `/vendors/${vendorId}/document-requests/${request.id}/files/${file.id}`,
        })),
      );
    return { rows, truncated: requests.length > VENDOR_DOCUMENT_OTHERS_MAX };
  }

  /** The PDFs of live (not voided) commercial agreement versions, newest version first, bounded. Staff only. */
  private async agreementVersionRows(
    vendorId: string,
  ): Promise<{ rows: VendorDocumentRow[]; truncated: boolean }> {
    const versions = await this.prisma.vendorCommercialAgreement.findMany({
      where: { vendorId, voidedAt: null, pdfKey: { not: null } },
      select: {
        id: true,
        version: true,
        pdfFileName: true,
        pdfSizeBytes: true,
        pdfUploadedAt: true,
        createdBy: { select: { name: true } },
      },
      orderBy: [{ version: 'desc' }],
      take: VENDOR_DOCUMENT_OTHERS_MAX + 1,
    });
    const rows = versions
      .slice(0, VENDOR_DOCUMENT_OTHERS_MAX)
      .flatMap((v): VendorDocumentRow[] =>
        v.pdfFileName && v.pdfSizeBytes !== null && v.pdfUploadedAt
          ? [
              {
                source: 'AGREEMENT',
                id: v.id,
                requestId: null,
                agreementId: v.id,
                kind: 'AGREEMENT',
                title: `Commercial agreement, version ${v.version}`,
                fileName: v.pdfFileName,
                sizeBytes: v.pdfSizeBytes,
                uploadedAt: v.pdfUploadedAt.toISOString(),
                uploadedBy: v.createdBy.name,
                expiresOn: null,
                archivedAt: null,
                downloadUrl: `/vendors/${vendorId}/agreements/${v.id}/file`,
              },
            ]
          : [],
      );
    return { rows, truncated: versions.length > VENDOR_DOCUMENT_OTHERS_MAX };
  }

  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete vendor file ${key}: ${(error as Error).message}`,
      );
    }
  }
}

function fileRow(
  row: Row,
  viewer: Viewer,
  downloadUrl: string,
): VendorDocumentRow {
  const file = toResponse(row, viewer);
  return {
    source: 'FILE',
    id: file.id,
    requestId: null,
    agreementId: null,
    kind: file.kind,
    title: file.title,
    fileName: file.fileName,
    sizeBytes: file.sizeBytes,
    uploadedAt: file.createdAt,
    uploadedBy: file.uploadedBy,
    expiresOn: file.expiresOn,
    archivedAt: file.archivedAt,
    downloadUrl,
  };
}

/** The signed agreement as one "All documents" row, or none when the vendor has no agreement file. */
function signedAgreementRow(
  vendorId: string,
  vendor: {
    agreementFileName: string | null;
    agreementSizeBytes: number | null;
    agreementUploadedAt: Date | null;
  },
  downloadUrl: string,
): VendorDocumentRow[] {
  const { agreementFileName, agreementSizeBytes, agreementUploadedAt } = vendor;
  if (
    !agreementFileName ||
    agreementSizeBytes === null ||
    !agreementUploadedAt
  ) {
    return [];
  }
  return [
    {
      source: 'AGREEMENT',
      id: vendorId,
      requestId: null,
      agreementId: null,
      kind: 'AGREEMENT',
      title: 'Signed agreement',
      fileName: agreementFileName,
      sizeBytes: agreementSizeBytes,
      uploadedAt: agreementUploadedAt.toISOString(),
      uploadedBy: null,
      expiresOn: null,
      archivedAt: null,
      downloadUrl,
    },
  ];
}

function sortNewestFirst(rows: VendorDocumentRow[]): VendorDocumentRow[] {
  return [...rows].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

/**
 * Locks the live vendor row `FOR UPDATE` (the lock the vendor's other writes take) and returns its agency, so the
 * storage limit is counted for the vendor's own agency. 404 when the vendor is gone or archived.
 */
async function lockVendor(
  tx: Tx,
  vendorId: string,
): Promise<{ agencyId: string }> {
  const [row] = await tx.$queryRaw<{ agencyId: string }[]>`
    SELECT "agencyId" FROM "vendors"
    WHERE "id" = ${vendorId} AND "archivedAt" IS NULL FOR UPDATE`;
  if (!row) throw new NotFoundException(VENDOR_NOT_FOUND);
  return row;
}
