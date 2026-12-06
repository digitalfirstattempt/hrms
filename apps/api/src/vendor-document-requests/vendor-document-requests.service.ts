import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canWorkVendorDocRequests,
  type VendorDocumentKind,
  VENDOR_DOC_REQUEST_KIND_LABEL,
  VENDOR_DOC_REQUEST_MAX_COMMENTS,
  VENDOR_DOC_REQUEST_MAX_OPEN,
  VENDOR_DOC_REQUEST_OPEN_STATUSES,
  VENDOR_DOC_REQUEST_REJECTED_MESSAGE,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorDocRequestScope } from '../common/data-scope.js';
import { FileStorageService } from '../common/file-storage.service.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type {
  Prisma,
  VendorDocRequestKind,
} from '../generated/prisma/client.js';
import { recordSensitiveRead } from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorDocumentsService } from '../vendors/vendor-documents.service.js';
import { findVendorInScope } from '../vendors/vendor-access.js';
import { notifyVendorReview } from '../vendors/vendor-onboarding-notices.js';
import type {
  CreateVendorDocRequestDto,
  ListVendorDocRequestsQuery,
  VendorDocRequestHistoryQuery,
} from './dto/vendor-document-request.dto.js';
import type {
  VendorDocRequestEventPage,
  VendorDocRequestPage,
  VendorDocRequestResponse,
} from './dto/vendor-document-request.response.js';
import {
  lockRequest,
  lockVendorOpen,
  openVersion,
  recordStep,
  REQUEST_NOT_FOUND,
  REQUEST_SELECT,
  staffRequestResponse,
} from './request-data.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

/** The re-verification row an accepted request vouches for (T-1010, D-895); other kinds have none. */
const DOCUMENT_OF_REQUEST: Partial<
  Record<VendorDocRequestKind, VendorDocumentKind>
> = {
  BANK_PROOF: 'BANK',
  GST_CERTIFICATE: 'GST',
  PAN_CARD: 'PAN',
  AGREEMENT: 'AGREEMENT',
};

const NAME_NEEDED = 'Name the document you need.';
const NOT_SUBMITTED = 'There is no submitted file to decide on.';
const ALREADY_CLOSED = 'This request is already closed.';
const TOO_MANY_OPEN = `A vendor can have at most ${VENDOR_DOC_REQUEST_MAX_OPEN} open requests. Close one first.`;

/**
 * Staff side of the vendor document requests (T-877, F-144, D-333 to D-335). Reads follow `vendorScope` through the
 * vendor (404 outside it); writes need a live vendor in scope whose review is not rejected, and the controller's `@Roles`
 * allows the Owner and Managers. Every step locks the request row, moves its status with a guarded update and writes
 * one `vendor_document_request_events` row in the same transaction.
 */
@Injectable()
export class VendorDocumentRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly documents: VendorDocumentsService,
  ) {}

  /** Newest first. */
  async list(
    caller: Caller,
    vendorId: string,
    query: ListVendorDocRequestsQuery,
  ): Promise<VendorDocRequestPage> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const where: Prisma.VendorDocumentRequestWhereInput = {
      AND: [
        vendorDocRequestScope(caller),
        { vendorId },
        query.status ? { status: query.status } : {},
      ],
    };
    const mayAct = canWorkVendorDocRequests(caller.role);
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorDocumentRequest.findMany({
            where,
            select: REQUEST_SELECT,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorDocumentRequest.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => staffRequestResponse(row, mayAct)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The vendor's whole history (or one request's), newest first. */
  async history(
    caller: Caller,
    vendorId: string,
    query: VendorDocRequestHistoryQuery,
  ): Promise<VendorDocRequestEventPage> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const where: Prisma.VendorDocumentRequestEventWhereInput = {
      vendorId,
      ...(query.requestId ? { requestId: query.requestId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorDocumentRequestEvent.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
            select: {
              id: true,
              requestId: true,
              kind: true,
              comment: true,
              fileVersion: true,
              createdAt: true,
              actor: { select: PERSON_SELECT },
              request: { select: { label: true } },
            },
          }),
          tx.vendorDocumentRequestEvent.count({ where }),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        requestId: row.requestId,
        requestLabel: row.request.label,
        kind: row.kind,
        comment: row.comment,
        fileVersion: row.fileVersion,
        by: row.actor,
        at: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    vendorId: string,
    dto: CreateVendorDocRequestDto,
  ): Promise<VendorDocRequestResponse> {
    const label =
      dto.kind === 'OTHER'
        ? dto.label
        : VENDOR_DOC_REQUEST_KIND_LABEL[dto.kind];
    if (!label) throw new BadRequestException(NAME_NEEDED);
    await this.assertWritable(caller, vendorId);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lockVendorOpen(tx, vendorId);
        const open = await tx.vendorDocumentRequest.findMany({
          where: {
            vendorId,
            status: { in: [...VENDOR_DOC_REQUEST_OPEN_STATUSES] },
          },
          select: { kind: true },
        });
        if (open.length >= VENDOR_DOC_REQUEST_MAX_OPEN) {
          throw new ConflictException(TOO_MANY_OPEN);
        }
        if (dto.kind !== 'OTHER' && open.some((r) => r.kind === dto.kind)) {
          throw new ConflictException(this.alreadyOpen(label));
        }
        const created = await tx.vendorDocumentRequest.create({
          data: {
            vendorId,
            kind: dto.kind,
            label,
            createdById: caller.id,
            events: {
              create: {
                vendorId,
                kind: 'REQUESTED',
                comment: dto.comment ?? null,
                actorId: caller.id,
              },
            },
          },
          select: { id: true },
        });
        return created.id;
      });
      return await this.read(caller, id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(this.alreadyOpen(label));
      }
      throw error;
    }
  }

  /** A review comment on an open request; the status stays. */
  comment(
    caller: Caller,
    vendorId: string,
    id: string,
    comment: string,
  ): Promise<VendorDocRequestResponse> {
    return this.step(caller, vendorId, id, async (tx, locked) => {
      if (!VENDOR_DOC_REQUEST_OPEN_STATUSES.some((s) => s === locked.status)) {
        throw new ConflictException(ALREADY_CLOSED);
      }
      const comments = await tx.vendorDocumentRequestEvent.count({
        where: { requestId: id, kind: 'COMMENTED' },
      });
      if (comments >= VENDOR_DOC_REQUEST_MAX_COMMENTS) {
        throw new ConflictException(
          `A request holds at most ${VENDOR_DOC_REQUEST_MAX_COMMENTS} comments. Accept it, cancel it or ask for a correction.`,
        );
      }
      await tx.vendorDocumentRequestEvent.create({
        data: {
          requestId: id,
          vendorId,
          kind: 'COMMENTED',
          comment,
          actorId: caller.id,
        },
      });
      await tx.vendorDocumentRequest.update({
        where: { id },
        data: { updatedAt: new Date() },
      });
    });
  }

  /** Sends a submitted file back with a comment the vendor must act on. */
  requestCorrection(
    caller: Caller,
    vendorId: string,
    id: string,
    comment: string,
  ): Promise<VendorDocRequestResponse> {
    return this.step(caller, vendorId, id, async (tx, locked) => {
      await recordStep(tx, {
        requestId: id,
        vendorId,
        current: locked.status,
        from: ['SUBMITTED'],
        notAllowed: NOT_SUBMITTED,
        to: 'CORRECTION_NEEDED',
        kind: 'CORRECTION_REQUESTED',
        comment,
        fileVersion: locked.fileCount,
        actorId: caller.id,
      });
      // T-2153, D-22153: the vendor and its staff are told, once per request and file version.
      await notifyVendorReview(tx, vendorId, {
        step: 'CORRECTION',
        key: `${id}:${locked.fileCount}`,
        label: locked.label,
        comment,
      });
    });
  }

  accept(
    caller: Caller,
    vendorId: string,
    id: string,
    comment: string | null,
  ): Promise<VendorDocRequestResponse> {
    return this.step(caller, vendorId, id, async (tx, locked) => {
      await recordStep(tx, {
        requestId: id,
        vendorId,
        current: locked.status,
        from: ['SUBMITTED'],
        notAllowed: NOT_SUBMITTED,
        to: 'ACCEPTED',
        kind: 'ACCEPTED',
        comment,
        fileVersion: locked.fileCount,
        actorId: caller.id,
      });
      const { kind } = await tx.vendorDocumentRequest.findUniqueOrThrow({
        where: { id },
        select: { kind: true },
      });
      const documentKind = DOCUMENT_OF_REQUEST[kind];
      if (documentKind) {
        await this.documents.verifyForAcceptedRequest(
          tx,
          vendorId,
          documentKind,
          caller.id,
          `Request accepted: ${locked.label}.`,
        );
      }
    });
  }

  /** Withdraws an open request (asked by mistake, no longer needed). */
  cancel(
    caller: Caller,
    vendorId: string,
    id: string,
    comment: string | null,
  ): Promise<VendorDocRequestResponse> {
    return this.step(caller, vendorId, id, (tx, locked) =>
      recordStep(tx, {
        requestId: id,
        vendorId,
        current: locked.status,
        from: VENDOR_DOC_REQUEST_OPEN_STATUSES,
        notAllowed: ALREADY_CLOSED,
        to: 'CANCELLED',
        kind: 'CANCELLED',
        comment,
        fileVersion: null,
        actorId: caller.id,
      }),
    );
  }

  async file(
    caller: Caller,
    vendorId: string,
    id: string,
    fileId: string,
  ): Promise<StoredFile> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    await this.assertVisible(caller, vendorId, id);
    const file = await openVersion(this.prisma, this.storage, id, fileId);
    // A vendor's KYC upload opened by staff (T-2154, D-22154b).
    try {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'VENDOR_DOCUMENT',
        { vendorId },
        fileId,
      );
    } catch (error) {
      // The caller never gets the stream, so it must not stay open on the file.
      file.stream.destroy();
      throw error;
    }
    return file;
  }

  /** Runs one write on the locked request, then reads it back. */
  private async step(
    caller: Caller,
    vendorId: string,
    id: string,
    run: (
      tx: Tx,
      locked: Awaited<ReturnType<typeof lockRequest>>,
    ) => Promise<void>,
  ): Promise<VendorDocRequestResponse> {
    await this.assertWritable(caller, vendorId);
    await this.assertVisible(caller, vendorId, id);
    await this.prisma.$transaction(async (tx) => {
      // The vendor row first, then the request (D-334): a rejection that commits after `assertWritable` is seen here.
      await lockVendorOpen(tx, vendorId);
      const locked = await lockRequest(tx, id, vendorId);
      await run(tx, locked);
    });
    return this.read(caller, id);
  }

  /** A live vendor in scope whose review is not rejected. */
  private async assertWritable(caller: Caller, vendorId: string) {
    const vendor = await findVendorInScope(
      this.prisma,
      caller,
      vendorId,
      { id: true, verificationStatus: true },
      true,
    );
    if (vendor.verificationStatus === 'REJECTED') {
      throw new ConflictException(VENDOR_DOC_REQUEST_REJECTED_MESSAGE);
    }
  }

  private async assertVisible(caller: Caller, vendorId: string, id: string) {
    const row = await this.prisma.vendorDocumentRequest.findFirst({
      where: { AND: [{ id, vendorId }, vendorDocRequestScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(REQUEST_NOT_FOUND);
  }

  private async read(
    caller: Caller,
    id: string,
  ): Promise<VendorDocRequestResponse> {
    const row = await this.prisma.vendorDocumentRequest.findFirst({
      where: { AND: [{ id }, vendorDocRequestScope(caller)] },
      select: REQUEST_SELECT,
    });
    if (!row) throw new NotFoundException(REQUEST_NOT_FOUND);
    return staffRequestResponse(row, canWorkVendorDocRequests(caller.role));
  }

  private alreadyOpen(label: string): string {
    return `A request for "${label}" is already open for this vendor.`;
  }
}
