import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BILLING_DISPUTE_ATTACHMENT_MAX,
  BILLING_DISPUTE_LIVE_STATUSES,
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  isOwner,
  type BillingDisputeStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { storedFileName } from '../candidates/resume-file.js';
import {
  documentType,
  type UploadedDocument,
} from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { InvoiceNotesService } from '../invoice-notes/invoice-notes.service.js';
import { outstandingOf } from '../invoices/gst.js';
import { formatRupees } from '../payments/rupees.js';
import { FileStorageService } from '../common/file-storage.service.js';
import type { StoredFile } from '../common/stored-file-download.js';
import { LimitsService } from '../limits/limits.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { disputeBase, disputeTotals } from './dispute-totals.js';
import type {
  BillingDisputeAttachmentResponse,
  BillingDisputeDetailResponse,
  BillingDisputePage,
  BillingDisputeResponse,
} from './dto/billing-disputes.response.js';
import type { CreateBillingDisputeDto } from './dto/create-billing-dispute.dto.js';
import type {
  ApproveBillingDisputeDto,
  DeclineBillingDisputeDto,
  ProposeBillingDisputeDto,
  WithdrawBillingDisputeDto,
} from './dto/decide-billing-dispute.dto.js';
import type { ListBillingDisputesQuery } from './dto/list-billing-disputes.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'name' | 'agencyId'>;

const INVOICE_NOT_FOUND = 'This invoice was not found.';
const DISPUTE_NOT_FOUND = 'This dispute was not found.';
const ATTACHMENT_NOT_FOUND = 'This file was not found.';
const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  invoiceId: true,
  kind: true,
  reason: true,
  amountPaise: true,
  description: true,
  status: true,
  createdAt: true,
  raisedBy: WHO,
  proposedOutcome: true,
  proposedAmountPaise: true,
  proposedNote: true,
  proposedBy: WHO,
  proposedAt: true,
  decisionNote: true,
  decidedBy: WHO,
  decidedAt: true,
  noteId: true,
  note: {
    select: {
      number: true,
      kind: true,
      subtotalPaise: true,
      totalPaise: true,
    },
  },
  invoice: {
    select: {
      number: true,
      clientId: true,
      clientName: true,
      status: true,
      totalPaise: true,
      settledPaise: true,
    },
  },
} satisfies Prisma.BillingDisputeSelect;

const ATTACHMENT_SELECT = {
  id: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  uploadedBy: WHO,
} satisfies Prisma.BillingDisputeAttachmentSelect;

function toAttachment(
  row: Prisma.BillingDisputeAttachmentGetPayload<{
    select: typeof ATTACHMENT_SELECT;
  }>,
): BillingDisputeAttachmentResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

type Row = Prisma.BillingDisputeGetPayload<{ select: typeof SELECT }>;

function respond(row: Row): BillingDisputeResponse {
  const { invoice, note, ...rest } = row;
  return {
    ...rest,
    number: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    outstandingPaise: outstandingOf(invoice),
    createdAt: row.createdAt.toISOString(),
    proposedAt: row.proposedAt?.toISOString() ?? null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    noteNumber: note?.number ?? null,
    noteKind: note?.kind ?? null,
    noteSubtotalPaise: note?.subtotalPaise ?? null,
    noteTotalPaise: note?.totalPaise ?? null,
  };
}

/**
 * Billing disputes and adjustments (T-909, F-176, D-378 to D-380). A dispute is recorded against an issued invoice,
 * a proposal names the outcome, a different person approves it, and approving a credit or debit raises the note through
 * `InvoiceNotesService.raiseIn` in the same transaction (D-379), so there is no second adjustment table. Every read
 * goes through `invoiceScope`; every step is a guarded `updateMany` on the status it leaves plus a
 * `billing_dispute_changes` row.
 */
@Injectable()
export class BillingDisputesService {
  private readonly logger = new Logger(BillingDisputesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notes: InvoiceNotesService,
    private readonly storage: FileStorageService,
    private readonly limits: LimitsService,
  ) {}

  async list(
    caller: Caller,
    query: ListBillingDisputesQuery,
  ): Promise<BillingDisputePage> {
    const base = disputeBase(caller, query);
    const narrow: Prisma.BillingDisputeWhereInput[] = [base];
    if (query.status) narrow.push({ status: query.status });
    if (query.kind) narrow.push({ kind: query.kind });
    const where: Prisma.BillingDisputeWhereInput = { AND: narrow };

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, totals] = await Promise.all([
        tx.billingDispute.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.billingDispute.count({ where }),
        disputeTotals(tx, base),
      ]);
      return { rows, total, totals };
    }, READ_TRANSACTION);

    return {
      items: found.rows.map(respond),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      contestedPaise: found.totals.contestedPaise,
      openCount: found.totals.openCount,
      openPaise: found.totals.openPaise,
      pendingApprovalCount: found.totals.pendingApprovalCount,
      creditedPaise: found.totals.creditedPaise,
      debitedPaise: found.totals.debitedPaise,
      upheldPaise: found.totals.upheldPaise,
    };
  }

  async get(caller: Caller, id: string): Promise<BillingDisputeDetailResponse> {
    const row = await this.prisma.billingDispute.findFirst({
      where: { AND: [{ id }, { invoice: invoiceScope(caller) }] },
      select: {
        ...SELECT,
        changes: {
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
            changedBy: WHO,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        attachments: {
          select: ATTACHMENT_SELECT,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!row) throw new NotFoundException(DISPUTE_NOT_FOUND);
    const { changes, attachments, ...rest } = row;
    return {
      ...respond(rest),
      attachments: attachments.map(toAttachment),
      trail: changes.map((c) => ({
        ...c,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  async record(
    caller: Caller,
    dto: CreateBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { AND: [{ id: dto.invoiceId }, invoiceScope(caller)] },
      select: { number: true, status: true, subtotalPaise: true },
    });
    if (!invoice) throw new NotFoundException(INVOICE_NOT_FOUND);
    if (invoice.status !== 'ISSUED') {
      throw new ConflictException(`${invoice.number} is void.`);
    }
    if (dto.amountPaise > invoice.subtotalPaise) {
      throw new BadRequestException(
        `The amount can not be more than the ${formatRupees(invoice.subtotalPaise)} before tax on ${invoice.number}.`,
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, dto.invoiceId);
      // The status read above was taken before the lock; a void that committed in between must still refuse.
      const stillIssued = await tx.invoice.findFirst({
        where: { id: dto.invoiceId, status: 'ISSUED' },
        select: { id: true },
      });
      if (!stillIssued) {
        throw new ConflictException(`${invoice.number} is void.`);
      }
      return tx.billingDispute.create({
        data: {
          invoiceId: dto.invoiceId,
          kind: dto.kind,
          reason: dto.reason,
          amountPaise: dto.amountPaise,
          description: dto.description,
          raisedById: caller.id,
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'OPEN',
              note: dto.description,
              changedById: caller.id,
            },
          },
        },
        select: SELECT,
      });
    });
    return respond(row);
  }

  async propose(
    caller: Caller,
    id: string,
    dto: ProposeBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    const found = await this.visible(caller, id);
    if (dto.outcome === 'NO_CHANGE') {
      if (dto.amountPaise !== undefined) {
        throw new BadRequestException(
          'No change to the invoice takes no amount; leave it out.',
        );
      }
    } else if (dto.amountPaise === undefined) {
      throw new BadRequestException('Enter the amount before tax.');
    } else if (dto.amountPaise > found.amountPaise) {
      const label = dto.outcome === 'CREDIT' ? 'credit' : 'debit';
      throw new BadRequestException(
        `A ${label} can not be more than the ${formatRupees(found.amountPaise)} before tax that is disputed.`,
      );
    }
    if (dto.outcome !== 'NO_CHANGE' && found.invoice.status !== 'ISSUED') {
      throw new ConflictException(
        `${found.invoice.number} is void; a credit or debit can not be raised on it.`,
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, found.invoiceId);
      if (dto.outcome !== 'NO_CHANGE') {
        const stillIssued = await tx.invoice.findFirst({
          where: { id: found.invoiceId, status: 'ISSUED' },
          select: { id: true },
        });
        if (!stillIssued) {
          throw new ConflictException(
            `${found.invoice.number} is void; a credit or debit can not be raised on it.`,
          );
        }
      }
      const { count } = await tx.billingDispute.updateMany({
        where: { id, status: 'OPEN' },
        data: {
          status: 'PENDING_APPROVAL',
          proposedOutcome: dto.outcome,
          proposedAmountPaise:
            dto.outcome === 'NO_CHANGE' ? null : dto.amountPaise,
          proposedNote: dto.note,
          proposedById: caller.id,
          proposedAt: new Date(),
          decisionNote: null,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'Only an open dispute can have a resolution proposed.',
        );
      }
      await this.log(tx, id, 'OPEN', 'PENDING_APPROVAL', dto.note, caller.id);
      await this.notifyAsked(tx, caller, found);
      return tx.billingDispute.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    });
    return respond(row);
  }

  /** Approving a credit or debit raises its note in this transaction; no change upholds the invoice. */
  async approve(
    caller: Caller,
    id: string,
    dto: ApproveBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    const found = await this.visible(caller, id);
    this.assertNotOwnProposal(caller, found);
    // Only a waiting proposal can be approved; anything else would reach `raiseNote` with no proposal (a 500) or
    // raise a note the guarded update then rolls back.
    if (found.status !== 'PENDING_APPROVAL') {
      throw new ConflictException('This dispute is not waiting for approval.');
    }
    const note = dto.note ?? null;
    const to = found.proposedOutcome === 'NO_CHANGE' ? 'UPHELD' : 'RESOLVED';
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, found.invoiceId);
      // The note is raised first (it locks the invoice), then the guarded update links it. The guard repeats the
      // proposal's time, so a proposal changed since it was read matches nothing and the whole transaction, note
      // included, rolls back.
      const noteId =
        to === 'RESOLVED' ? await this.raiseNote(tx, caller, found) : null;
      const { count } = await tx.billingDispute.updateMany({
        where: {
          id,
          status: 'PENDING_APPROVAL',
          proposedAt: found.proposedAt,
        },
        data: {
          status: to,
          noteId,
          decisionNote: note,
          decidedById: caller.id,
          decidedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'This dispute is not waiting for approval.',
        );
      }
      await this.log(tx, id, 'PENDING_APPROVAL', to, note, caller.id);
      const updated = await tx.billingDispute.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
      await this.notifyDecided(tx, caller, updated, 'approved');
      return updated;
    });
    return respond(row);
  }

  /** The proposal goes back to open with the reason, so someone can put forward another. */
  async decline(
    caller: Caller,
    id: string,
    dto: DeclineBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    const found = await this.visible(caller, id);
    this.assertNotOwnProposal(caller, found);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, found.invoiceId);
      const { count } = await tx.billingDispute.updateMany({
        where: {
          id,
          status: 'PENDING_APPROVAL',
          proposedAt: found.proposedAt,
        },
        data: { status: 'OPEN', decisionNote: dto.note },
      });
      if (count === 0) {
        throw new ConflictException(
          'This dispute is not waiting for approval.',
        );
      }
      await this.log(tx, id, 'PENDING_APPROVAL', 'OPEN', dto.note, caller.id);
      const updated = await tx.billingDispute.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
      await this.notifyDecided(tx, caller, updated, 'declined');
      return updated;
    });
    return respond(row);
  }

  /**
   * The person who recorded it, or the Owner, takes it back while it is not decided, with a reason. The guard repeats
   * the status and the proposal's time, so a withdrawal racing an approval matches nothing and one of them gets 409.
   * A proposer whose resolution was waiting is told.
   */
  async withdraw(
    caller: Caller,
    id: string,
    dto: WithdrawBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    const found = await this.visible(caller, id);
    if (found.raisedById !== caller.id && !isOwner(caller.role)) {
      throw new ForbiddenException(
        'Only the person who recorded a dispute, or the Owner, can withdraw it.',
      );
    }
    if (!BILLING_DISPUTE_LIVE_STATUSES.some((st) => st === found.status)) {
      throw new ConflictException('This dispute is already decided.');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockInvoice(tx, found.invoiceId);
      const { count } = await tx.billingDispute.updateMany({
        where: {
          id,
          status: found.status,
          proposedAt: found.proposedAt,
        },
        data: { status: 'WITHDRAWN', decisionNote: dto.note },
      });
      if (count === 0) {
        throw new ConflictException('This dispute is already decided.');
      }
      await this.log(tx, id, found.status, 'WITHDRAWN', dto.note, caller.id);
      const updated = await tx.billingDispute.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
      if (found.status === 'PENDING_APPROVAL') {
        await this.notifyDecided(tx, caller, updated, 'withdrew');
      }
      return updated;
    });
    return respond(row);
  }

  /**
   * Attaches the client's email or deduction statement (T-1172, D-951) while the dispute is live. The file is written
   * first and removed when the row is refused; the count and the status are checked under the invoice's row lock.
   */
  async attach(
    caller: Caller,
    id: string,
    file: UploadedDocument | undefined,
  ): Promise<BillingDisputeAttachmentResponse> {
    const found = await this.visible(caller, id);
    if (!file) throw new BadRequestException('Choose a file to upload.');
    if (file.size === 0) throw new BadRequestException('The file is empty.');
    if (file.size > EMPLOYEE_DOCUMENT_MAX_BYTES) {
      throw new BadRequestException(DOCUMENT_TOO_LARGE);
    }
    const type = documentType(file);
    if (!type) {
      throw new BadRequestException('The file must be a PDF, JPG or PNG.');
    }
    const key = this.storage.newKey(type.extension);
    await this.storage.write(key, file.buffer);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lockInvoice(tx, found.invoiceId);
        const live = await tx.billingDispute.findFirst({
          where: { id, status: { in: [...BILLING_DISPUTE_LIVE_STATUSES] } },
          select: { id: true },
        });
        if (!live) {
          throw new ConflictException(
            'This dispute is decided; it takes no more files.',
          );
        }
        const held = await tx.billingDisputeAttachment.count({
          where: { disputeId: id },
        });
        if (held >= BILLING_DISPUTE_ATTACHMENT_MAX) {
          throw new ConflictException(
            `A dispute holds at most ${BILLING_DISPUTE_ATTACHMENT_MAX} files.`,
          );
        }
        await this.limits.assertWithin(
          tx,
          caller.agencyId,
          'STORAGE_BYTES',
          file.size,
        );
        return tx.billingDisputeAttachment.create({
          data: {
            disputeId: id,
            key,
            fileName: storedFileName(
              file.originalname,
              type.extension,
              'attachment',
            ),
            mimeType: type.mimeType,
            sizeBytes: file.size,
            uploadedById: caller.id,
          },
          select: ATTACHMENT_SELECT,
        });
      });
      return toAttachment(row);
    } catch (error) {
      await this.removeQuietly(key);
      throw error;
    }
  }

  /** One file of a dispute in the caller's scope, opened for streaming; 404 outside it. */
  async attachment(
    caller: Caller,
    id: string,
    attachmentId: string,
  ): Promise<StoredFile> {
    const row = await this.prisma.billingDisputeAttachment.findFirst({
      where: {
        id: attachmentId,
        dispute: { AND: [{ id }, { invoice: invoiceScope(caller) }] },
      },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    if (!row) throw new NotFoundException(ATTACHMENT_NOT_FOUND);
    const file = await this.storage.read(row.key);
    if (!file) {
      this.logger.error(`Dispute file missing for ${row.id}.`);
      throw new NotFoundException(ATTACHMENT_NOT_FOUND);
    }
    return {
      stream: file.stream,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: file.size,
    };
  }

  /** Nobody above the Owner can check the Owner's own proposal; everyone else is checked by someone else (D-378, as D-204). */
  private assertNotOwnProposal(
    caller: Caller,
    found: { proposedById: string | null },
  ): void {
    if (found.proposedById === caller.id && !isOwner(caller.role)) {
      throw new ForbiddenException(
        'You can not decide a resolution you proposed.',
      );
    }
  }

  private async raiseNote(
    tx: Prisma.TransactionClient,
    caller: Caller,
    found: {
      invoiceId: string;
      proposedOutcome: 'CREDIT' | 'DEBIT' | 'NO_CHANGE' | null;
      proposedAmountPaise: number | null;
      proposedNote: string | null;
    },
  ): Promise<string> {
    if (
      found.proposedOutcome === null ||
      found.proposedOutcome === 'NO_CHANGE' ||
      found.proposedAmountPaise === null ||
      found.proposedNote === null
    ) {
      throw new Error('A dispute resolved with a note must carry a proposal.');
    }
    return this.notes.raiseIn(
      tx,
      caller,
      {
        invoiceId: found.invoiceId,
        kind: found.proposedOutcome,
        reason: 'CORRECTION',
        amountPaise: found.proposedAmountPaise,
        description: found.proposedNote,
      },
      { withinOwed: true },
    );
  }

  /**
   * Row lock on the invoice, taken before a dispute is written or changes live status. Collections locks the same
   * row (`lockOverdue`) before it counts live disputes, so a follow-up and a dispute serialize (T-1174, D-935).
   */
  private async lockInvoice(tx: Prisma.TransactionClient, invoiceId: string) {
    await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId} FOR UPDATE`;
  }

  private log(
    tx: Prisma.TransactionClient,
    disputeId: string,
    from: BillingDisputeStatus,
    to: BillingDisputeStatus,
    note: string | null,
    changedById: string,
  ) {
    return tx.billingDisputeChange.create({
      data: { disputeId, fromStatus: from, toStatus: to, note, changedById },
    });
  }

  /** Tells the Owners and the client's Manager (never the caller) that a resolution waits for approval. */
  private async notifyAsked(
    tx: Prisma.TransactionClient,
    caller: Caller,
    found: { invoiceId: string },
  ) {
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: found.invoiceId },
      select: {
        number: true,
        clientName: true,
        client: { select: { managerId: true } },
      },
    });
    const people = await tx.user.findMany({
      where: {
        ...inAgency(caller),
        archivedAt: null,
        OR: [{ role: 'BOSS' }, { id: invoice.client.managerId }],
      },
      select: { id: true },
    });
    await createNotifications(
      tx,
      people
        .filter((p) => p.id !== caller.id)
        .map((p) => ({
          userId: p.id,
          kind: 'DISPUTE_ASKED' as const,
          message: `${caller.name} proposed a resolution of the dispute on invoice ${invoice.number} of ${invoice.clientName}.`,
        })),
    );
  }

  private async notifyDecided(
    tx: Prisma.TransactionClient,
    caller: Caller,
    row: Row,
    verb: 'approved' | 'declined' | 'withdrew',
  ) {
    if (!row.proposedBy || row.proposedBy.id === caller.id) return;
    await createNotifications(tx, [
      {
        userId: row.proposedBy.id,
        kind: 'DISPUTE_DECIDED' as const,
        message: `${caller.name} ${verb} the ${verb === 'withdrew' ? 'dispute, with your resolution waiting, on' : 'resolution of the dispute on'} invoice ${row.invoice.number} of ${row.invoice.clientName}.`,
      },
    ]);
  }

  /** The dispute, 404 unless its invoice is in the caller's scope. */
  private async visible(caller: Caller, id: string) {
    const found = await this.prisma.billingDispute.findFirst({
      where: { AND: [{ id }, { invoice: invoiceScope(caller) }] },
      select: {
        id: true,
        invoiceId: true,
        status: true,
        amountPaise: true,
        raisedById: true,
        proposedById: true,
        proposedAt: true,
        proposedOutcome: true,
        proposedAmountPaise: true,
        proposedNote: true,
        invoice: { select: { number: true, status: true } },
      },
    });
    if (!found) throw new NotFoundException(DISPUTE_NOT_FOUND);
    return found;
  }

  /** Best effort: a failed cleanup must never hide the error that caused it. */
  private async removeQuietly(key: string) {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete dispute file ${key}: ${(error as Error).message}`,
      );
    }
  }
}
