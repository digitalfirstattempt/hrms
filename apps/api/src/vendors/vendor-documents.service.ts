import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS,
  VENDOR_DOCUMENT_KINDS,
  vendorDocumentState,
  type VendorDocumentKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  SetVendorDocumentScheduleDto,
  VendorDocumentNoteDto,
} from './dto/vendor-document.dto.js';
import type {
  VendorDocumentEventPage,
  VendorDocumentResponse,
} from './dto/vendor-document.response.js';
import { reviewDay } from './vendor-document-schedule.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Db = Pick<
  Prisma.TransactionClient,
  'vendor' | 'vendorDocument' | 'vendorDocumentEvent' | '$queryRaw'
>;

const NOT_FOUND = 'This vendor was not found.';
const EXPIRED =
  'This document has expired. Set a new expiry date before you verify it.';
const EMPTY_SCHEDULE = 'Give a review interval, an expiry date, or both.';

const DOCUMENT_SELECT = {
  id: true,
  kind: true,
  reviewIntervalDays: true,
  expiresOn: true,
  changeReportedOn: true,
  dueOn: true,
  lastVerifiedAt: true,
  verifiedBy: { select: PERSON_SELECT },
  vendor: { select: { createdAt: true } },
} satisfies Prisma.VendorDocumentSelect;

type DocumentRow = Prisma.VendorDocumentGetPayload<{
  select: typeof DOCUMENT_SELECT;
}>;

function toResponse(row: DocumentRow, today: string): VendorDocumentResponse {
  const dueOn = fromDbDate(row.dueOn);
  const expiresOn = fromDbDate(row.expiresOn);
  return {
    id: row.id,
    kind: row.kind,
    state: vendorDocumentState(dueOn, expiresOn, today),
    reviewIntervalDays: row.reviewIntervalDays,
    expiresOn,
    dueOn,
    changeReportedOn: fromDbDate(row.changeReportedOn),
    lastVerifiedAt: row.lastVerifiedAt?.toISOString() ?? null,
    verifiedBy: row.verifiedBy,
  };
}

/** The clock of a stored document, ready for `reviewDay`. */
function clockOf(row: DocumentRow) {
  return {
    startedOn: indiaDay(row.lastVerifiedAt ?? row.vendor.createdAt),
    reviewIntervalDays: row.reviewIntervalDays,
    expiresOn: fromDbDate(row.expiresOn),
    changeReportedOn: fromDbDate(row.changeReportedOn),
  };
}

/**
 * A vendor's bank, GST, PAN and agreement documents and their re-verification schedule (T-885, F-152, D-249 to D-251).
 * Reads follow `vendorScope`; writes (the route allows the Owner and Managers) need an active vendor in scope, else 404.
 * Every write logs who, when and what in `vendor_document_events`. The four rows are written with the vendor; `ensure`
 * fills them in for a vendor that has none, so a reader never sees fewer than four.
 */
@Injectable()
export class VendorDocumentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Writes the vendor's missing document rows, first reviewed one default interval after it was added. */
  async ensure(db: Db, vendorId: string): Promise<void> {
    const vendor = await db.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      select: { createdAt: true },
    });
    await db.vendorDocument.createMany({
      data: VENDOR_DOCUMENT_KINDS.map((kind) => {
        const reviewIntervalDays = VENDOR_DOCUMENT_DEFAULT_INTERVAL_DAYS[kind];
        return {
          vendorId,
          kind,
          reviewIntervalDays,
          dueOn: toDbDate(
            reviewDay({
              startedOn: indiaDay(vendor.createdAt),
              reviewIntervalDays,
              expiresOn: null,
              changeReportedOn: null,
            }),
          ),
        };
      }),
      skipDuplicates: true,
    });
  }

  async list(
    caller: Caller,
    vendorId: string,
  ): Promise<VendorDocumentResponse[]> {
    await this.assertVisible(caller, vendorId);
    await this.ensure(this.prisma, vendorId);
    const rows = await this.prisma.vendorDocument.findMany({
      where: { vendorId },
      select: DOCUMENT_SELECT,
    });
    const today = indiaDay(new Date());
    return VENDOR_DOCUMENT_KINDS.flatMap((kind) => {
      const row = rows.find((r) => r.kind === kind);
      return row ? [toResponse(row, today)] : [];
    });
  }

  async events(
    caller: Caller,
    vendorId: string,
    query: PaginationQuery,
  ): Promise<VendorDocumentEventPage> {
    await this.assertVisible(caller, vendorId);
    const where = { document: { vendorId } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorDocumentEvent.findMany({
        where,
        select: {
          id: true,
          kind: true,
          dueOn: true,
          note: true,
          createdAt: true,
          document: { select: { kind: true } },
          changedBy: { select: PERSON_SELECT },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorDocumentEvent.count({ where }),
    ]);
    return {
      items: rows.map(({ document, dueOn, createdAt, ...row }) => ({
        ...row,
        documentKind: document.kind,
        dueOn: fromDbDate(dueOn),
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Staff checked the document again: the clock restarts today and any reported change is cleared. */
  async verify(
    caller: Caller,
    vendorId: string,
    kind: VendorDocumentKind,
    dto: VendorDocumentNoteDto,
  ): Promise<VendorDocumentResponse> {
    return this.write(caller, vendorId, kind, async (tx, row, today) => {
      if (row.expiresOn && fromDbDate(row.expiresOn) < today) {
        throw new ConflictException(EXPIRED);
      }
      await this.markVerified(tx, row, today, caller.id, dto.note);
    });
  }

  /**
   * Accepting a vendor's document request vouches for the matching document (T-1010, D-895): the clock restarts and a
   * log row is written, in the request's transaction. An expired document, or a request kind with no document row
   * (identity proof, company registration, other), is left as it is.
   */
  async verifyForAcceptedRequest(
    tx: Db,
    vendorId: string,
    kind: VendorDocumentKind,
    userId: string,
    note: string,
  ): Promise<void> {
    await this.ensure(tx, vendorId);
    await this.lock(tx, vendorId, kind);
    const row = await tx.vendorDocument.findUniqueOrThrow({
      where: { vendorId_kind: { vendorId, kind } },
      select: DOCUMENT_SELECT,
    });
    const today = indiaDay(new Date());
    if (row.expiresOn && fromDbDate(row.expiresOn) < today) return;
    await this.markVerified(tx, row, today, userId, note);
  }

  private async markVerified(
    tx: Db,
    row: DocumentRow,
    today: string,
    userId: string,
    note: string | null | undefined,
  ): Promise<void> {
    const dueOn = reviewDay({
      ...clockOf(row),
      startedOn: today,
      changeReportedOn: null,
    });
    await tx.vendorDocument.update({
      where: { id: row.id },
      data: {
        lastVerifiedAt: new Date(),
        verifiedById: userId,
        changeReportedOn: null,
        dueOn: toDbDate(dueOn),
      },
    });
    await this.log(tx, row.id, 'VERIFIED', dueOn, userId, note);
  }

  /** Staff were told the detail changed (a new bank account): the document is due for review today. */
  async reportChange(
    caller: Caller,
    vendorId: string,
    kind: VendorDocumentKind,
    dto: VendorDocumentNoteDto,
  ): Promise<VendorDocumentResponse> {
    return this.write(caller, vendorId, kind, (tx, row, today) =>
      this.markChanged(tx, row, today, caller.id, dto.note),
    );
  }

  /** Changes the review interval, the expiry day, or both. A waiting change stays due. */
  async setSchedule(
    caller: Caller,
    vendorId: string,
    kind: VendorDocumentKind,
    dto: SetVendorDocumentScheduleDto,
  ): Promise<VendorDocumentResponse> {
    if (dto.reviewIntervalDays === undefined && dto.expiresOn === undefined) {
      throw new BadRequestException(EMPTY_SCHEDULE);
    }
    return this.write(caller, vendorId, kind, async (tx, row) => {
      const next = {
        ...clockOf(row),
        ...(dto.reviewIntervalDays === undefined
          ? {}
          : { reviewIntervalDays: dto.reviewIntervalDays }),
        ...(dto.expiresOn === undefined ? {} : { expiresOn: dto.expiresOn }),
      };
      const dueOn = reviewDay(next);
      await tx.vendorDocument.update({
        where: { id: row.id },
        data: {
          reviewIntervalDays: next.reviewIntervalDays,
          expiresOn: toDbDate(next.expiresOn),
          dueOn: toDbDate(dueOn),
        },
      });
      const expiry = next.expiresOn ? `expires ${next.expiresOn}` : 'no expiry';
      await this.log(
        tx,
        row.id,
        'SCHEDULED',
        dueOn,
        caller.id,
        `Every ${next.reviewIntervalDays} days, ${expiry}.`,
      );
    });
  }

  /**
   * A change to a vendor's detail that its document vouches for (a new GSTIN, a new agreement file, a new bank
   * account): the document is due today (D-250). Runs in the caller's transaction, so the change and the due mark
   * stand or fall together.
   */
  async flagChanged(
    tx: Db,
    vendorId: string,
    kind: VendorDocumentKind,
    userId: string,
    note: string,
  ): Promise<void> {
    await this.ensure(tx, vendorId);
    await this.lock(tx, vendorId, kind);
    const row = await tx.vendorDocument.findUniqueOrThrow({
      where: { vendorId_kind: { vendorId, kind } },
      select: DOCUMENT_SELECT,
    });
    await this.markChanged(tx, row, indiaDay(new Date()), userId, note);
  }

  /** Row lock: Prisma can't express FOR UPDATE. A verify and a reported change on one document then run one after the other, so neither reads a row the other is about to change. */
  private async lock(tx: Db, vendorId: string, kind: VendorDocumentKind) {
    await tx.$queryRaw`
      SELECT "id" FROM "vendor_documents"
      WHERE "vendorId" = ${vendorId} AND "kind" = ${kind}::"VendorDocumentKind"
      FOR UPDATE`;
  }

  private async markChanged(
    tx: Db,
    row: DocumentRow,
    today: string,
    userId: string,
    note: string | null | undefined,
  ): Promise<void> {
    const dueOn = reviewDay({ ...clockOf(row), changeReportedOn: today });
    await tx.vendorDocument.update({
      where: { id: row.id },
      data: { changeReportedOn: toDbDate(today), dueOn: toDbDate(dueOn) },
    });
    await this.log(tx, row.id, 'CHANGED', dueOn, userId, note);
  }

  private log(
    tx: Db,
    documentId: string,
    kind: 'VERIFIED' | 'CHANGED' | 'SCHEDULED',
    dueOn: string,
    changedById: string,
    note: string | null | undefined,
  ) {
    return tx.vendorDocumentEvent.create({
      data: { documentId, kind, dueOn: toDbDate(dueOn), note, changedById },
    });
  }

  /** Runs a write on one document of an active vendor in the caller's scope, in a transaction, and returns the document. */
  private async write(
    caller: Caller,
    vendorId: string,
    kind: VendorDocumentKind,
    action: (tx: Db, row: DocumentRow, today: string) => Promise<void>,
  ): Promise<VendorDocumentResponse> {
    const vendor = await this.prisma.vendor.findFirst({
      where: {
        AND: [{ id: vendorId }, { archivedAt: null }, vendorScope(caller)],
      },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    const today = indiaDay(new Date());
    return this.prisma.$transaction(async (tx) => {
      await this.ensure(tx, vendorId);
      await this.lock(tx, vendorId, kind);
      const row = await tx.vendorDocument.findUniqueOrThrow({
        where: { vendorId_kind: { vendorId, kind } },
        select: DOCUMENT_SELECT,
      });
      await action(tx, row, today);
      const saved = await tx.vendorDocument.findUniqueOrThrow({
        where: { id: row.id },
        select: DOCUMENT_SELECT,
      });
      return toResponse(saved, today);
    });
  }

  private async assertVisible(caller: Caller, vendorId: string) {
    const vendor = await this.prisma.vendor.findFirst({
      where: { AND: [{ id: vendorId }, vendorScope(caller)] },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
  }
}
