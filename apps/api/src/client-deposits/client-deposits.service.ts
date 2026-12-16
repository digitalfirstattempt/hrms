import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_PAISE, type DepositEntryKind } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientDepositScope,
  invoiceClientScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CloseDepositDto } from './dto/close-deposit.dto.js';
import type { CreateDepositDto } from './dto/create-deposit.dto.js';
import type {
  DepositEntryPage,
  DepositEntryResponse,
  DepositPage,
  DepositResponse,
} from './dto/deposit.response.js';
import type { ListDepositsQuery } from './dto/list-deposits.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { RecordDepositEntryDto } from './dto/record-deposit-entry.dto.js';
import type { ReverseDepositEntryDto } from './dto/reverse-deposit-entry.dto.js';
import { entryDelta, reversalDelta } from './deposit-rules.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const DEPOSIT_NOT_FOUND = 'This deposit was not found.';
const CLIENT_NOT_FOUND = 'This client was not found.';
const ENTRY_NOT_FOUND = 'This ledger row was not found.';
const CLOSED = 'This deposit is closed.';

const WHO = { select: { id: true, name: true } } as const;

const SELECT = {
  id: true,
  kind: true,
  title: true,
  status: true,
  createdAt: true,
  closedAt: true,
  autoOffset: true,
  expiresOn: true,
  clientId: true,
  client: { select: { name: true } },
  agreementId: true,
  agreement: { select: { title: true } },
  openedBy: WHO,
  closedBy: WHO,
} satisfies Prisma.ClientDepositSelect;

type Row = Prisma.ClientDepositGetPayload<{ select: typeof SELECT }>;

function respond(row: Row, balancePaise: number): DepositResponse {
  const { client, agreement, ...rest } = row;
  return {
    ...rest,
    clientName: client.name,
    agreementTitle: agreement?.title ?? null,
    balancePaise,
    expiresOn: row.expiresOn ? fromDbDate(row.expiresOn) : null,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

/** One row of the ledger query: SQL gives enums and sums as text and bigint. */
type EntryRow = {
  id: string;
  kind: DepositEntryKind;
  deltaPaise: number;
  balanceAfter: bigint;
  occurredOn: Date;
  invoiceId: string | null;
  invoiceNumber: string | null;
  reversesId: string | null;
  reversed: boolean;
  method: DepositEntryResponse['method'];
  reference: string | null;
  note: string | null;
  createdById: string;
  createdByName: string;
  createdAt: Date;
};

function respondEntry(row: EntryRow): DepositEntryResponse {
  return {
    id: row.id,
    kind: row.kind,
    amountPaise: Math.abs(row.deltaPaise),
    deltaPaise: row.deltaPaise,
    balanceAfterPaise: Number(row.balanceAfter),
    occurredOn: fromDbDate(row.occurredOn),
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoiceNumber,
    reversesId: row.reversesId,
    reversed: row.reversed,
    method: row.method,
    reference: row.reference,
    note: row.note,
    createdBy: { id: row.createdById, name: row.createdByName },
    createdAt: row.createdAt.toISOString(),
  };
}

/** The invoice row `FOR UPDATE` returns. */
type LockedInvoice = {
  clientId: string;
  number: string;
  status: 'ISSUED' | 'VOID';
  totalPaise: number;
  settledPaise: number;
};

/**
 * Security deposits and advances (T-907, F-174, D-312 to D-314). A deposit is a header; its balance is the sum of its
 * append-only ledger (`client_deposit_entries`), never a stored number. Every read goes through
 * `clientDepositScope`. Every write locks the deposit row first (then, for an offset or its reversal, the invoice
 * row), re-checks scope under the lock, and writes the ledger row and the invoice's `settledPaise` in one transaction.
 */
@Injectable()
export class ClientDepositsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListDepositsQuery): Promise<DepositPage> {
    const filters: Prisma.ClientDepositWhereInput[] = [
      clientDepositScope(caller),
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.kind) filters.push({ kind: query.kind });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ title: contains }, { client: { name: contains } }],
      });
    }
    const base: Prisma.ClientDepositWhereInput = { AND: filters };
    const where: Prisma.ClientDepositWhereInput = query.status
      ? { AND: [base, { status: query.status }] }
      : base;

    const found = await this.prisma.$transaction(async (tx) => {
      const [rows, total, held, open] = await Promise.all([
        tx.clientDeposit.findMany({
          where,
          select: SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.clientDeposit.count({ where }),
        tx.clientDepositEntry.aggregate({
          where: { deposit: base },
          _sum: { deltaPaise: true },
        }),
        tx.clientDeposit.count({ where: { AND: [base, { status: 'OPEN' }] } }),
      ]);
      const sums = await tx.clientDepositEntry.groupBy({
        by: ['depositId'],
        where: { depositId: { in: rows.map((r) => r.id) } },
        _sum: { deltaPaise: true },
      });
      const balances = new Map(
        sums.map((s) => [s.depositId, s._sum.deltaPaise ?? 0]),
      );
      return { rows, total, held, open, balances };
    }, READ_TRANSACTION);

    return {
      items: found.rows.map((r) => respond(r, found.balances.get(r.id) ?? 0)),
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      heldPaise: found.held._sum.deltaPaise ?? 0,
      openCount: found.open,
    };
  }

  async get(caller: Caller, id: string): Promise<DepositResponse> {
    return this.read(this.prisma, caller, id);
  }

  /** The ledger, newest first, each row with the balance just after it. */
  async entries(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<DepositEntryPage> {
    await this.visible(this.prisma, caller, id);
    const { skip, take } = pageArgs(query);
    const { rows, total } = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<EntryRow[]>(Prisma.sql`
        SELECT e."id", e."kind"::text AS "kind", e."deltaPaise",
          (SUM(e."deltaPaise") OVER (ORDER BY e."createdAt", e."id"))::bigint AS "balanceAfter",
          e."occurredOn", e."invoiceId", i."number" AS "invoiceNumber", e."reversesId",
          (r."id" IS NOT NULL) AS "reversed", e."method"::text AS "method", e."reference", e."note",
          e."createdById", u."name" AS "createdByName", e."createdAt"
        FROM "client_deposit_entries" e
        JOIN "users" u ON u."id" = e."createdById"
        LEFT JOIN "invoices" i ON i."id" = e."invoiceId"
        LEFT JOIN "client_deposit_entries" r ON r."reversesId" = e."id"
        WHERE e."depositId" = ${id}
        ORDER BY e."createdAt" DESC, e."id" DESC
        LIMIT ${take} OFFSET ${skip}`);
      const total = await tx.clientDepositEntry.count({
        where: { depositId: id },
      });
      return { rows, total };
    }, READ_TRANSACTION);
    return {
      items: rows.map(respondEntry),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async open(caller: Caller, dto: CreateDepositDto): Promise<DepositResponse> {
    const day = this.pastDay(dto.receivedOn);
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id: dto.clientId }, invoiceClientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    if (dto.agreementId) {
      const agreement = await this.prisma.clientAgreement.findFirst({
        where: {
          id: dto.agreementId,
          clientId: dto.clientId,
          archivedAt: null,
        },
        select: { id: true },
      });
      if (!agreement) {
        throw new BadRequestException(
          'Choose one of this client’s agreements.',
        );
      }
    }
    if (dto.kind !== 'ADVANCE' && (dto.autoOffset || dto.expiresOn)) {
      throw new BadRequestException(
        'Only an advance can offset invoices or expire.',
      );
    }
    if (dto.expiresOn && dto.expiresOn < day.toISOString().slice(0, 10)) {
      throw new BadRequestException(
        'The expiry can not be before the day received.',
      );
    }
    const created = await this.prisma.clientDeposit.create({
      data: {
        clientId: dto.clientId,
        agreementId: dto.agreementId ?? null,
        kind: dto.kind,
        title: dto.title,
        autoOffset: dto.autoOffset ?? false,
        expiresOn: dto.expiresOn ? toDbDate(dto.expiresOn) : null,
        openedById: caller.id,
        entries: {
          create: {
            kind: 'RECEIVED',
            deltaPaise: dto.amountPaise,
            occurredOn: day,
            method: dto.method ?? null,
            reference: dto.reference ?? null,
            note: dto.note ?? null,
            createdById: caller.id,
          },
        },
      },
      select: SELECT,
    });
    return respond(created, dto.amountPaise);
  }

  async record(
    caller: Caller,
    id: string,
    dto: RecordDepositEntryDto,
  ): Promise<DepositResponse> {
    const day = this.pastDay(dto.occurredOn);
    if (dto.kind === 'OFFSET' && !dto.invoiceId) {
      throw new BadRequestException('Choose the invoice to offset.');
    }
    if (dto.kind !== 'OFFSET' && dto.invoiceId) {
      throw new BadRequestException('Only an offset names an invoice.');
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, caller, id);
      if (locked.status !== 'OPEN') throw new ConflictException(CLOSED);
      const balance = await this.balanceOf(tx, id);
      if (dto.kind === 'RECEIVED') {
        if (balance + dto.amountPaise > MAX_INVOICE_PAISE) {
          throw new BadRequestException(
            `The balance can not pass ${formatRupees(MAX_INVOICE_PAISE)}.`,
          );
        }
      } else if (dto.amountPaise > balance) {
        throw new BadRequestException(
          `Only ${formatRupees(balance)} is held; the amount can not be more.`,
        );
      }
      if (dto.kind === 'OFFSET' && dto.invoiceId) {
        const invoice = await this.lockInvoice(tx, dto.invoiceId);
        if (!invoice || invoice.clientId !== locked.clientId) {
          throw new NotFoundException(
            'This invoice was not found for this client.',
          );
        }
        if (invoice.status !== 'ISSUED') {
          throw new ConflictException(`${invoice.number} is void.`);
        }
        if (locked.expiresOn && fromDbDate(locked.expiresOn) < dto.occurredOn) {
          throw new ConflictException(
            `This deposit expired on ${fromDbDate(locked.expiresOn)}; it can not offset an invoice after that.`,
          );
        }
        const owed = invoice.totalPaise - invoice.settledPaise;
        if (owed <= 0) {
          throw new ConflictException(`${invoice.number} is paid in full.`);
        }
        if (dto.amountPaise > owed) {
          throw new BadRequestException(
            `${invoice.number} owes only ${formatRupees(owed)}; the offset can not be more.`,
          );
        }
        await tx.invoice.update({
          where: { id: dto.invoiceId },
          data: { settledPaise: { increment: dto.amountPaise } },
        });
      }
      await tx.clientDepositEntry.create({
        data: {
          depositId: id,
          kind: dto.kind,
          deltaPaise: entryDelta(dto.kind, dto.amountPaise),
          occurredOn: day,
          invoiceId: dto.invoiceId ?? null,
          method: dto.method ?? null,
          reference: dto.reference ?? null,
          note: dto.note ?? null,
          createdById: caller.id,
        },
      });
      return this.read(tx, caller, id);
    });
  }

  /** Undoes one row with a REVERSAL row; an offset's amount comes off the invoice's settled total again. */
  async reverse(
    caller: Caller,
    id: string,
    entryId: string,
    dto: ReverseDepositEntryDto,
  ): Promise<DepositResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await this.lock(tx, caller, id);
        if (locked.status !== 'OPEN') throw new ConflictException(CLOSED);
        const entry = await tx.clientDepositEntry.findFirst({
          where: { id: entryId, depositId: id },
          select: {
            id: true,
            kind: true,
            deltaPaise: true,
            invoiceId: true,
            reversal: { select: { id: true } },
          },
        });
        if (!entry) throw new NotFoundException(ENTRY_NOT_FOUND);
        if (entry.kind === 'REVERSAL') {
          throw new BadRequestException('A reversal can not be reversed.');
        }
        if (entry.reversal) {
          throw new ConflictException('This row is already reversed.');
        }
        const delta = reversalDelta(entry.deltaPaise);
        const balance = await this.balanceOf(tx, id);
        if (balance + delta < 0) {
          throw new ConflictException(
            'Reversing this would take the balance below zero. Reverse the later rows first.',
          );
        }
        if (balance + delta > MAX_INVOICE_PAISE) {
          throw new ConflictException(
            `The balance can not pass ${formatRupees(MAX_INVOICE_PAISE)}.`,
          );
        }
        if (entry.kind === 'OFFSET' && entry.invoiceId) {
          const invoice = await this.lockInvoice(tx, entry.invoiceId);
          if (invoice?.status === 'VOID') {
            throw new ConflictException(
              `${invoice.number} is void, so this offset can not be reversed.`,
            );
          }
          if (!invoice || invoice.settledPaise < delta) {
            throw new ConflictException(
              'The invoice no longer shows this offset as settled.',
            );
          }
          await tx.invoice.update({
            where: { id: entry.invoiceId },
            data: { settledPaise: { decrement: delta } },
          });
        }
        await tx.clientDepositEntry.create({
          data: {
            depositId: id,
            kind: 'REVERSAL',
            deltaPaise: delta,
            occurredOn: toDbDate(indiaDay(new Date())),
            invoiceId: entry.invoiceId,
            reversesId: entry.id,
            note: dto.reason,
            createdById: caller.id,
          },
        });
        return this.read(tx, caller, id);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This row is already reversed.');
      }
      throw error;
    }
  }

  /** Settles the deposit: a balance left is refunded or forfeited first, then the deposit is CLOSED. */
  async close(
    caller: Caller,
    id: string,
    dto: CloseDepositDto,
  ): Promise<DepositResponse> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, caller, id);
      if (locked.status !== 'OPEN') throw new ConflictException(CLOSED);
      const balance = await this.balanceOf(tx, id);
      if (balance > 0) {
        if (!dto.remaining) {
          throw new ConflictException(
            `${formatRupees(balance)} is still held. Choose to refund or forfeit it.`,
          );
        }
        await tx.clientDepositEntry.create({
          data: {
            depositId: id,
            kind: dto.remaining,
            deltaPaise: entryDelta(dto.remaining, balance),
            occurredOn: toDbDate(indiaDay(new Date())),
            note: dto.note ?? null,
            createdById: caller.id,
          },
        });
      }
      await tx.clientDeposit.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: new Date(), closedById: caller.id },
      });
      return this.read(tx, caller, id);
    });
  }

  /** A `YYYY-MM-DD` day as a database date, 400 when it is after today in India. */
  private pastDay(day: string): Date {
    if (day > indiaDay(new Date())) {
      throw new BadRequestException('The date can not be in the future.');
    }
    return toDbDate(day);
  }

  private async read(
    db: Pick<Prisma.TransactionClient, 'clientDeposit' | 'clientDepositEntry'>,
    caller: Caller,
    id: string,
  ): Promise<DepositResponse> {
    const row = await db.clientDeposit.findFirst({
      where: { AND: [{ id }, clientDepositScope(caller)] },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(DEPOSIT_NOT_FOUND);
    return respond(row, await this.balanceOf(db, id));
  }

  /** 404 unless the deposit is in the caller's scope. */
  private async visible(
    db: Pick<Prisma.TransactionClient, 'clientDeposit'>,
    caller: Caller,
    id: string,
  ) {
    const row = await db.clientDeposit.findFirst({
      where: { AND: [{ id }, clientDepositScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(DEPOSIT_NOT_FOUND);
  }

  /** The balance: the sum of the ledger. */
  private async balanceOf(
    db: Pick<Prisma.TransactionClient, 'clientDepositEntry'>,
    depositId: string,
  ): Promise<number> {
    const sum = await db.clientDepositEntry.aggregate({
      where: { depositId },
      _sum: { deltaPaise: true },
    });
    return sum._sum.deltaPaise ?? 0;
  }

  /** Row lock on the deposit (every write takes it first); scope is re-checked under it. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
  ): Promise<{
    status: 'OPEN' | 'CLOSED';
    clientId: string;
    expiresOn: Date | null;
  }> {
    const [locked] = await tx.$queryRaw<
      { status: 'OPEN' | 'CLOSED'; clientId: string; expiresOn: Date | null }[]
    >`SELECT "status"::text AS "status", "clientId", "expiresOn" FROM "client_deposits" WHERE "id" = ${id} FOR UPDATE`;
    if (!locked) throw new NotFoundException(DEPOSIT_NOT_FOUND);
    await this.visible(tx, caller, id);
    return locked;
  }

  /** Row lock on the invoice (payments, voids, write-offs and collections lock the same row). */
  private async lockInvoice(
    tx: Prisma.TransactionClient,
    invoiceId: string,
  ): Promise<LockedInvoice | undefined> {
    const [locked] = await tx.$queryRaw<LockedInvoice[]>`
      SELECT "clientId", "number", "status"::text AS "status", "totalPaise", "settledPaise" FROM "invoices"
      WHERE "id" = ${invoiceId} FOR UPDATE`;
    return locked;
  }
}
