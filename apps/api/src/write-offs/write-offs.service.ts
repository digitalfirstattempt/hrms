import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner, type WriteOffStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { LIVE_DISPUTE_WHERE } from '../billing-disputes/dispute-totals.js';
import { invoiceScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { outstandingOf } from '../invoices/gst.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateWriteOffDto } from './dto/create-write-off.dto.js';
import type {
  ApproveWriteOffDto,
  RejectWriteOffDto,
} from './dto/decide-write-off.dto.js';
import type { ListWriteOffsQuery } from './dto/list-write-offs.query.js';
import type {
  WriteOffPage,
  WriteOffResponse,
} from './dto/write-offs.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'name' | 'agencyId'>;

const INVOICE_NOT_FOUND = 'This invoice was not found.';
const WRITE_OFF_NOT_FOUND = 'This write-off was not found.';

const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  invoiceId: true,
  amountPaise: true,
  reason: true,
  status: true,
  createdAt: true,
  decisionNote: true,
  decidedAt: true,
  requestedBy: WHO,
  decidedBy: WHO,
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
} satisfies Prisma.InvoiceWriteOffSelect;

type Row = Prisma.InvoiceWriteOffGetPayload<{ select: typeof SELECT }>;

/** The row `FOR UPDATE` returns for the invoice a write-off is against. */
type LockedInvoice = {
  number: string;
  clientName: string;
  status: 'ISSUED' | 'VOID';
  totalPaise: number;
  settledPaise: number;
};

function respond(row: Row): WriteOffResponse {
  const { invoice, ...rest } = row;
  return {
    ...rest,
    number: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    outstandingPaise: outstandingOf(invoice),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

/**
 * Write-off approval (T-862, F-129, D-204 to D-206): a request to forgive part or all of what an issued
 * invoice owes, decided by the Owner or the client's Manager. Every read goes through `invoiceScope`;
 * every write locks the invoice row first, re-checks scope under the lock, and writes the record, its
 * `invoice_write_off_changes` row and (on approval) the invoice's `settledPaise` in one transaction.
 */
@Injectable()
export class WriteOffsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListWriteOffsQuery): Promise<WriteOffPage> {
    const filters: Prisma.InvoiceWriteOffWhereInput[] = [
      { invoice: invoiceScope(caller) },
    ];
    if (query.invoiceId) filters.push({ invoiceId: query.invoiceId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        invoice: { OR: [{ clientName: contains }, { number: contains }] },
      });
    }
    const base: Prisma.InvoiceWriteOffWhereInput = { AND: filters };
    const where: Prisma.InvoiceWriteOffWhereInput = query.status
      ? { AND: [base, { status: query.status }] }
      : base;

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, pending, approved] = await Promise.all([
        tx.invoiceWriteOff.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.invoiceWriteOff.count({ where }),
        tx.invoiceWriteOff.aggregate({
          where: { AND: [base, { status: 'PENDING' }] },
          _count: { _all: true },
          _sum: { amountPaise: true },
        }),
        tx.invoiceWriteOff.aggregate({
          where: { AND: [base, { status: 'APPROVED' }] },
          _sum: { amountPaise: true },
        }),
      ]);
      return { rows, total, pending, approved };
    }, READ_TRANSACTION);

    return {
      items: found.rows.map(respond),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      pendingCount: found.pending._count._all,
      pendingPaise: found.pending._sum.amountPaise ?? 0,
      approvedPaise: found.approved._sum.amountPaise ?? 0,
    };
  }

  async request(
    caller: Caller,
    dto: CreateWriteOffDto,
  ): Promise<WriteOffResponse> {
    await this.visibleInvoice(caller, dto.invoiceId);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const locked = await this.lock(tx, caller, dto.invoiceId);
        if (locked.status !== 'ISSUED') {
          throw new ConflictException(`${locked.number} is void.`);
        }
        const owed = locked.totalPaise - locked.settledPaise;
        if (owed <= 0) {
          throw new ConflictException(`${locked.number} is paid in full.`);
        }
        if (dto.amountPaise > owed) {
          throw new BadRequestException(
            `The write-off can not be more than the ${formatRupees(owed)} ${locked.number} still owes.`,
          );
        }
        await this.refuseWhenDisputed(tx, dto.invoiceId, locked.number);
        const open = await tx.invoiceWriteOff.findFirst({
          where: { invoiceId: dto.invoiceId, status: 'PENDING' },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException(
            `${locked.number} already has a write-off waiting for a decision.`,
          );
        }
        const created = await tx.invoiceWriteOff.create({
          data: {
            invoiceId: dto.invoiceId,
            amountPaise: dto.amountPaise,
            reason: dto.reason,
            requestedById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'PENDING',
                note: dto.reason,
                changedById: caller.id,
              },
            },
          },
          select: SELECT,
        });
        await this.notifyAsked(tx, caller, dto.invoiceId, locked, dto);
        return created;
      });
      return respond(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This invoice already has a write-off waiting for a decision.',
        );
      }
      throw error;
    }
  }

  approve(
    caller: Caller,
    id: string,
    dto: ApproveWriteOffDto,
  ): Promise<WriteOffResponse> {
    return this.decide(caller, id, 'APPROVED', dto.note ?? null);
  }

  reject(
    caller: Caller,
    id: string,
    dto: RejectWriteOffDto,
  ): Promise<WriteOffResponse> {
    return this.decide(caller, id, 'REJECTED', dto.note);
  }

  /** The requester withdraws a write-off that is still waiting. */
  async cancel(caller: Caller, id: string): Promise<WriteOffResponse> {
    const found = await this.visibleWriteOff(caller, id);
    if (found.requestedById !== caller.id) {
      throw new ForbiddenException(
        'Only the person who asked can cancel a write-off.',
      );
    }
    return this.settle(caller, found, 'CANCELLED', null);
  }

  private async decide(
    caller: Caller,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ): Promise<WriteOffResponse> {
    const found = await this.visibleWriteOff(caller, id);
    // Nobody above the Owner can check the Owner's own request; everyone else is checked by someone else (D-204).
    if (found.requestedById === caller.id && !isOwner(caller.role)) {
      throw new ForbiddenException(
        'You can not decide a write-off you asked for.',
      );
    }
    return this.settle(caller, found, to, note);
  }

  /** The one place a PENDING write-off moves: lock the invoice, guarded `updateMany` on PENDING, the log row, and on approval the invoice. */
  private async settle(
    caller: Caller,
    found: { id: string; invoiceId: string; amountPaise: number },
    to: WriteOffStatus,
    note: string | null,
  ): Promise<WriteOffResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, caller, found.invoiceId);
      const { count } = await tx.invoiceWriteOff.updateMany({
        where: { id: found.id, status: 'PENDING' },
        data: {
          status: to,
          decisionNote: note,
          decidedById: caller.id,
          decidedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException('This write-off is already decided.');
      }
      if (to === 'APPROVED') {
        if (locked.status !== 'ISSUED') {
          throw new ConflictException(
            `${locked.number} is void; reject this write-off.`,
          );
        }
        await this.refuseWhenDisputed(tx, found.invoiceId, locked.number);
        const owed = locked.totalPaise - locked.settledPaise;
        if (found.amountPaise > owed) {
          throw new ConflictException(
            `${locked.number} owes only ${formatRupees(owed)} now, less than this write-off. Reject it and ask again.`,
          );
        }
        await tx.invoice.update({
          where: { id: found.invoiceId },
          data: {
            settledPaise: { increment: found.amountPaise },
            offsetPaise: { increment: found.amountPaise },
          },
        });
      }
      await tx.invoiceWriteOffChange.create({
        data: {
          writeOffId: found.id,
          fromStatus: 'PENDING',
          toStatus: to,
          note,
          changedById: caller.id,
        },
      });
      const updated = await tx.invoiceWriteOff.findUniqueOrThrow({
        where: { id: found.id },
        select: SELECT,
      });
      if (to !== 'CANCELLED') {
        await createNotifications(
          tx,
          updated.requestedBy.id === caller.id
            ? []
            : [
                {
                  userId: updated.requestedBy.id,
                  kind: 'WRITE_OFF_DECIDED' as const,
                  message: `${caller.name} ${to === 'APPROVED' ? 'approved' : 'rejected'} the write-off of ${formatRupees(found.amountPaise)} on invoice ${locked.number} of ${locked.clientName}.`,
                },
              ],
        );
      }
      return updated;
    });
    return respond(row);
  }

  /** A live dispute pauses collections (D-935); the amount is still contested, so it can not be written off meanwhile. */
  private async refuseWhenDisputed(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    number: string,
  ) {
    const disputed = await tx.invoice.count({
      where: { AND: [{ id: invoiceId }, LIVE_DISPUTE_WHERE] },
    });
    if (disputed > 0) {
      throw new ConflictException(
        `${number} is disputed. It can not be written off until the dispute ends.`,
      );
    }
  }

  /** Tells the Owners and the client's Manager (never the caller) that a write-off waits for a decision. */
  private async notifyAsked(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
    locked: LockedInvoice,
    dto: CreateWriteOffDto,
  ) {
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      select: { client: { select: { managerId: true } } },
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
          kind: 'WRITE_OFF_ASKED' as const,
          message: `${caller.name} asked to write off ${formatRupees(dto.amountPaise)} on invoice ${locked.number} of ${locked.clientName}.`,
        })),
    );
  }

  /** The write-off, 404 unless its invoice is in the caller's scope. */
  private async visibleWriteOff(caller: Caller, id: string) {
    const found = await this.prisma.invoiceWriteOff.findFirst({
      where: { AND: [{ id }, { invoice: invoiceScope(caller) }] },
      select: {
        id: true,
        invoiceId: true,
        amountPaise: true,
        requestedById: true,
      },
    });
    if (!found) throw new NotFoundException(WRITE_OFF_NOT_FOUND);
    return found;
  }

  /** 404 unless the invoice is in the caller's scope. */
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

  /** Row lock on the invoice (payments, voids and collections lock the same row); scope is re-checked under it. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    invoiceId: string,
  ): Promise<LockedInvoice> {
    const [locked] = await tx.$queryRaw<LockedInvoice[]>`
      SELECT "number", "clientName", "status", "totalPaise", "settledPaise" FROM "invoices"
      WHERE "id" = ${invoiceId} FOR UPDATE`;
    if (!locked) throw new NotFoundException(INVOICE_NOT_FOUND);
    await this.visibleInvoice(caller, invoiceId, tx);
    return locked;
  }
}
