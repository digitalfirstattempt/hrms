import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BILLING_DISPUTE_LIVE_STATUSES,
  COMMITMENT_MAX_DAYS_AHEAD,
  INVOICE_STANDING_LABEL,
  type CollectionFocus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ownerAndClientManagerIds } from '../common/invoice-recipients.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  isRealDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { UNPAID_DEBIT_NOTE } from '../invoice-notes/unpaid-debit-note.js';
import { outstandingOf, standingOf } from '../invoices/gst.js';
import { standingWhere } from '../invoices/invoice-totals.js';
import { LIVE_DISPUTE_WHERE } from '../billing-disputes/dispute-totals.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatRupees } from '../payments/rupees.js';
import type { CloseCommitmentDto } from './dto/close-commitment.dto.js';
import type {
  RaiseCollectionEscalationDto,
  ResolveCollectionEscalationDto,
} from './dto/collection-note.dto.js';
import type { ListCollectionsQuery } from './dto/list-collections.query.js';
import type { RecordCommitmentDto } from './dto/record-commitment.dto.js';
import type {
  CollectionEscalationPage,
  CollectionEscalationResponse,
  CollectionPage,
  CollectionRow,
  CommitmentPage,
  CommitmentResponse,
} from './dto/collections.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'name' | 'agencyId'>;

const INVOICE_NOT_FOUND = 'This invoice was not found.';
const COMMITMENT_NOT_FOUND = 'This commitment was not found.';
const ESCALATION_NOT_FOUND = 'This escalation was not found.';

const WHO = { select: { id: true, name: true } } as const;

const COMMITMENT_SELECT = {
  id: true,
  invoiceId: true,
  amountPaise: true,
  promisedOn: true,
  note: true,
  status: true,
  createdAt: true,
  closeNote: true,
  closedAt: true,
  createdBy: WHO,
  closedBy: WHO,
} satisfies Prisma.PaymentCommitmentSelect;

type CommitmentRow = Prisma.PaymentCommitmentGetPayload<{
  select: typeof COMMITMENT_SELECT;
}>;

const ESCALATION_SELECT = {
  id: true,
  invoiceId: true,
  status: true,
  note: true,
  createdAt: true,
  resolutionNote: true,
  resolvedAt: true,
  raisedBy: WHO,
  resolvedBy: WHO,
} satisfies Prisma.CollectionEscalationSelect;

type EscalationRow = Prisma.CollectionEscalationGetPayload<{
  select: typeof ESCALATION_SELECT;
}>;

const LIST_SELECT = {
  id: true,
  number: true,
  clientId: true,
  clientName: true,
  dueDate: true,
  status: true,
  totalPaise: true,
  settledPaise: true,
  commitments: {
    where: { status: 'OPEN' },
    select: { id: true, amountPaise: true, promisedOn: true },
    take: 1,
  },
  collectionEscalations: {
    where: { status: 'OPEN' },
    select: { id: true, createdAt: true },
    take: 1,
  },
  billingDisputes: {
    where: { status: { in: [...BILLING_DISPUTE_LIVE_STATUSES] } },
    select: { id: true },
    take: 1,
  },
} satisfies Prisma.InvoiceSelect;

/** The row `FOR UPDATE` returns for the invoice a follow-up is written against. */
type LockedInvoice = {
  number: string;
  status: 'ISSUED' | 'VOID';
  dueDate: Date;
  totalPaise: number;
  settledPaise: number;
};

function commitmentResponse(
  row: CommitmentRow,
  today: string,
): CommitmentResponse {
  const promisedOn = fromDbDate(row.promisedOn);
  return {
    ...row,
    promisedOn,
    missed: row.status === 'OPEN' && promisedOn < today,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

function escalationResponse(row: EscalationRow): CollectionEscalationResponse {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/** The focus of the list as an invoice filter; `today` is the India day. */
export function focusWhere(
  focus: CollectionFocus,
  today: string,
): Prisma.InvoiceWhereInput {
  const day = toDbDate(today);
  switch (focus) {
    case 'NO_COMMITMENT':
      return { commitments: { none: { status: 'OPEN' } } };
    case 'COMMITTED':
      return {
        commitments: { some: { status: 'OPEN', promisedOn: { gte: day } } },
      };
    case 'MISSED':
      return {
        commitments: { some: { status: 'OPEN', promisedOn: { lt: day } } },
      };
    case 'ESCALATED':
      return { collectionEscalations: { some: { status: 'OPEN' } } };
    default:
      return focus satisfies never;
  }
}

/**
 * Collections follow-up on overdue invoices (T-861, F-128, D-177, D-178, D-179): the list of overdue
 * invoices with where each stands (reminders sent, open promise, open escalation), promises to pay and
 * escalations. Reminders themselves stay `POST /invoices/:id/remind` (T-517). Every read goes through
 * `invoiceScope`; every write locks the invoice row first, re-reads it, checks it and writes the record
 * and its log row in one transaction.
 */
@Injectable()
export class CollectionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListCollectionsQuery,
    now: Date = new Date(),
  ): Promise<CollectionPage> {
    const today = indiaDay(now);
    const overdue = standingWhere('OVERDUE', today, this.prisma.invoice.fields);
    // An invoice paid or voided with a follow-up still open stays listed so it can be closed (D-177).
    const filters: Prisma.InvoiceWhereInput[] = [
      invoiceScope(caller),
      {
        OR: [
          overdue,
          { commitments: { some: { status: 'OPEN' } } },
          { collectionEscalations: { some: { status: 'OPEN' } } },
        ],
      },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ clientName: contains }, { number: contains }],
      });
    }
    const base: Prisma.InvoiceWhereInput = { AND: filters };
    const where: Prisma.InvoiceWhereInput = query.focus
      ? { AND: [base, focusWhere(query.focus, today)] }
      : base;

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, sum, missedCount, escalatedCount] = await Promise.all(
        [
          tx.invoice.findMany({
            where,
            select: LIST_SELECT,
            orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.invoice.count({ where }),
          tx.invoice.aggregate({
            where: { AND: [base, overdue] },
            _count: { _all: true },
            _sum: { totalPaise: true, settledPaise: true },
          }),
          tx.invoice.count({
            where: { AND: [base, focusWhere('MISSED', today)] },
          }),
          tx.invoice.count({
            where: { AND: [base, focusWhere('ESCALATED', today)] },
          }),
        ],
      );
      const debitOwed = await tx.invoiceNote.groupBy({
        by: ['invoiceId'],
        where: {
          invoiceId: { in: rows.map((r) => r.id) },
          ...UNPAID_DEBIT_NOTE,
          invoice: { status: 'ISSUED' },
        },
        _sum: { totalPaise: true },
      });
      const debitOverdue = await tx.invoiceNote.aggregate({
        where: {
          ...UNPAID_DEBIT_NOTE,
          invoice: { AND: [base, overdue] },
        },
        _sum: { totalPaise: true },
      });
      const reminders = await tx.invoiceEmail.groupBy({
        by: ['invoiceId'],
        where: {
          invoiceId: { in: rows.map((r) => r.id) },
          kind: 'REMINDER',
          status: 'SENT',
        },
        _count: { _all: true },
        _max: { createdAt: true },
      });
      return {
        rows,
        total,
        sum,
        missedCount,
        escalatedCount,
        reminders,
        debitOwed,
        debitOverdue,
      };
    }, READ_TRANSACTION);

    const debitOf = new Map(
      found.debitOwed.map((d) => [d.invoiceId, d._sum.totalPaise ?? 0]),
    );
    const reminderOf = new Map(found.reminders.map((r) => [r.invoiceId, r]));
    const items: CollectionRow[] = found.rows.map((row) => {
      const dueDate = fromDbDate(row.dueDate);
      const commitment = row.commitments[0];
      const escalation = row.collectionEscalations[0];
      const reminder = reminderOf.get(row.id);
      const promisedOn = commitment ? fromDbDate(commitment.promisedOn) : null;
      return {
        invoiceId: row.id,
        number: row.number,
        clientId: row.clientId,
        clientName: row.clientName,
        dueDate,
        standing: standingOf({ ...row, dueDate }, today),
        daysOverdue: Math.max(0, daysBetween(dueDate, today)),
        totalPaise: row.totalPaise,
        outstandingPaise: outstandingOf(row),
        debitOwedPaise: debitOf.get(row.id) ?? 0,
        reminders: {
          count: reminder?._count._all ?? 0,
          lastAt: reminder?._max.createdAt?.toISOString() ?? null,
        },
        commitment:
          commitment && promisedOn
            ? {
                id: commitment.id,
                amountPaise: commitment.amountPaise,
                promisedOn,
                missed: promisedOn < today,
              }
            : null,
        disputed: row.billingDisputes.length > 0,
        escalation: escalation
          ? {
              id: escalation.id,
              createdAt: escalation.createdAt.toISOString(),
            }
          : null,
      };
    });
    return {
      items,
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      overdueCount: found.sum._count._all,
      overduePaise:
        (found.sum._sum.totalPaise ?? 0) -
        (found.sum._sum.settledPaise ?? 0) +
        (found.debitOverdue._sum.totalPaise ?? 0),
      overdueDebitOwedPaise: found.debitOverdue._sum.totalPaise ?? 0,
      missedCount: found.missedCount,
      escalatedCount: found.escalatedCount,
    };
  }

  async commitments(
    caller: Caller,
    invoiceId: string,
    query: PaginationQuery,
    now: Date = new Date(),
  ): Promise<CommitmentPage> {
    await this.visibleInvoice(caller, invoiceId);
    const where: Prisma.PaymentCommitmentWhereInput = { invoiceId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.paymentCommitment.findMany({
        where,
        select: COMMITMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.paymentCommitment.count({ where }),
    ]);
    const today = indiaDay(now);
    return {
      items: rows.map((row) => commitmentResponse(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async recordCommitment(
    caller: Caller,
    invoiceId: string,
    dto: RecordCommitmentDto,
    now: Date = new Date(),
  ): Promise<CommitmentResponse> {
    const today = indiaDay(now);
    if (!isRealDay(dto.promisedOn)) {
      throw new BadRequestException('Enter the promised date.');
    }
    if (dto.promisedOn < today) {
      throw new BadRequestException(
        'The promised date can not be in the past.',
      );
    }
    if (dto.promisedOn > addDays(today, COMMITMENT_MAX_DAYS_AHEAD)) {
      throw new BadRequestException(
        `The promised date can be at most ${COMMITMENT_MAX_DAYS_AHEAD} days ahead.`,
      );
    }
    await this.visibleInvoice(caller, invoiceId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const locked = await this.lockOverdue(tx, caller, invoiceId, today);
        const owed = locked.totalPaise - locked.settledPaise;
        if (dto.amountPaise > owed) {
          throw new BadRequestException(
            `The promised amount can not be more than the ${formatRupees(owed)} ${locked.number} still owes.`,
          );
        }
        const open = await tx.paymentCommitment.findFirst({
          where: { invoiceId, status: 'OPEN' },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException(
            `${locked.number} already has an open commitment. Close it first.`,
          );
        }
        return tx.paymentCommitment.create({
          data: {
            invoiceId,
            amountPaise: dto.amountPaise,
            promisedOn: toDbDate(dto.promisedOn),
            note: dto.note ?? null,
            createdById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'OPEN',
                note: dto.note ?? null,
                changedById: caller.id,
              },
            },
          },
          select: COMMITMENT_SELECT,
        });
      });
      return commitmentResponse(row, today);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This invoice already has an open commitment. Close it first.',
        );
      }
      throw error;
    }
  }

  async closeCommitment(
    caller: Caller,
    invoiceId: string,
    id: string,
    dto: CloseCommitmentDto,
    now: Date = new Date(),
  ): Promise<CommitmentResponse> {
    await this.visibleInvoice(caller, invoiceId);
    const found = await this.prisma.paymentCommitment.findFirst({
      where: { id, invoiceId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(COMMITMENT_NOT_FOUND);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller, invoiceId);
      // Only an OPEN row moves: a second close (two calls at once) matches none and is a 409.
      const { count } = await tx.paymentCommitment.updateMany({
        where: { id, invoiceId, status: 'OPEN' },
        data: {
          status: dto.outcome,
          closeNote: dto.note ?? null,
          closedById: caller.id,
          closedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException('This commitment is already closed.');
      }
      await tx.paymentCommitmentChange.create({
        data: {
          commitmentId: id,
          fromStatus: 'OPEN',
          toStatus: dto.outcome,
          note: dto.note ?? null,
          changedById: caller.id,
        },
      });
      return tx.paymentCommitment.findUniqueOrThrow({
        where: { id },
        select: COMMITMENT_SELECT,
      });
    });
    return commitmentResponse(row, indiaDay(now));
  }

  async escalations(
    caller: Caller,
    invoiceId: string,
    query: PaginationQuery,
  ): Promise<CollectionEscalationPage> {
    await this.visibleInvoice(caller, invoiceId);
    const where: Prisma.CollectionEscalationWhereInput = { invoiceId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.collectionEscalation.findMany({
        where,
        select: ESCALATION_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.collectionEscalation.count({ where }),
    ]);
    return {
      items: rows.map(escalationResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async raiseEscalation(
    caller: Caller,
    invoiceId: string,
    dto: RaiseCollectionEscalationDto,
    now: Date = new Date(),
  ): Promise<CollectionEscalationResponse> {
    const today = indiaDay(now);
    await this.visibleInvoice(caller, invoiceId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const locked = await this.lockOverdue(tx, caller, invoiceId, today);
        const disputed = await tx.invoice.count({
          where: { AND: [{ id: invoiceId }, LIVE_DISPUTE_WHERE] },
        });
        if (disputed > 0) {
          throw new ConflictException(
            `${locked.number} is disputed. It can not be escalated until the dispute ends.`,
          );
        }
        const open = await tx.collectionEscalation.findFirst({
          where: { invoiceId, status: 'OPEN' },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException(`${locked.number} is already escalated.`);
        }
        const created = await tx.collectionEscalation.create({
          data: {
            invoiceId,
            note: dto.note,
            raisedById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'OPEN',
                note: dto.note,
                changedById: caller.id,
              },
            },
          },
          select: ESCALATION_SELECT,
        });
        await this.notifyEscalated(tx, caller, invoiceId, locked.number);
        return created;
      });
      return escalationResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This invoice is already escalated.');
      }
      throw error;
    }
  }

  async resolveEscalation(
    caller: Caller,
    invoiceId: string,
    id: string,
    dto: ResolveCollectionEscalationDto,
  ): Promise<CollectionEscalationResponse> {
    await this.visibleInvoice(caller, invoiceId);
    const found = await this.prisma.collectionEscalation.findFirst({
      where: { id, invoiceId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(ESCALATION_NOT_FOUND);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller, invoiceId);
      const { count } = await tx.collectionEscalation.updateMany({
        where: { id, invoiceId, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolutionNote: dto.note,
          resolvedById: caller.id,
          resolvedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException('This escalation is already resolved.');
      }
      await tx.collectionEscalationChange.create({
        data: {
          escalationId: id,
          fromStatus: 'OPEN',
          toStatus: 'RESOLVED',
          note: dto.note,
          changedById: caller.id,
        },
      });
      return tx.collectionEscalation.findUniqueOrThrow({
        where: { id },
        select: ESCALATION_SELECT,
      });
    });
    return escalationResponse(row);
  }

  /** Tells the Owner and the client's Manager (never the caller) that an invoice was escalated, in the raise's transaction (D-178). */
  private async notifyEscalated(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
    number: string,
  ) {
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      select: {
        clientId: true,
        clientName: true,
        client: { select: { managerId: true } },
      },
    });
    const recipients = await ownerAndClientManagerIds(
      tx,
      caller,
      invoice.client.managerId,
    );
    await createNotifications(
      tx,
      recipients.map((userId) => ({
        userId,
        kind: 'COLLECTION_ESCALATED' as const,
        clientId: invoice.clientId,
        message: `${caller.name} escalated overdue invoice ${number} of ${invoice.clientName}.`,
      })),
    );
  }

  /** 404 unless the invoice is in the caller's scope (void and paid ones included: their history stays readable). */
  private async visibleInvoice(
    caller: Caller,
    invoiceId: string,
    db: Pick<Prisma.TransactionClient, 'invoice'> = this.prisma,
  ) {
    const row = await db.invoice.findFirst({
      where: { AND: [{ id: invoiceId }, invoiceScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(INVOICE_NOT_FOUND);
  }

  /** Row lock on the invoice (Prisma can't express FOR UPDATE); payments and voids lock the same row. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
  ): Promise<LockedInvoice> {
    const [locked] = await tx.$queryRaw<LockedInvoice[]>`
      SELECT "number", "status", "dueDate", "totalPaise", "settledPaise" FROM "invoices"
      WHERE "id" = ${invoiceId} FOR UPDATE`;
    if (!locked) throw new NotFoundException(INVOICE_NOT_FOUND);
    // The scope check before the transaction ran before the lock; the client may have moved to another manager since.
    await this.visibleInvoice(caller, invoiceId, tx);
    return locked;
  }

  /** Locks the invoice and 409s unless it is overdue now: only an overdue invoice gets a new promise or escalation. */
  private async lockOverdue(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
    today: string,
  ): Promise<LockedInvoice> {
    const locked = await this.lock(tx, caller, invoiceId);
    const standing = standingOf(
      { ...locked, dueDate: fromDbDate(locked.dueDate) },
      today,
    );
    if (standing !== 'OVERDUE') {
      throw new ConflictException(
        `Only an overdue invoice has a collections follow-up; ${locked.number} is ${INVOICE_STANDING_LABEL[standing].toLowerCase()}.`,
      );
    }
    return locked;
  }
}
