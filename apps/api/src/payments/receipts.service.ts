import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceClientScope, receiptScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import { notifyReceiptPosted } from './receipt-notices.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AllocateReceiptDto } from './dto/allocate-receipt.dto.js';
import type { CreateReceiptDto } from './dto/create-receipt.dto.js';
import type { ListReceiptsQuery } from './dto/list-receipts.query.js';
import type { ReceiptPage, ReceiptResponse } from './dto/receipt.response.js';
import {
  type AllocationInput,
  allocateReceipt,
  lockReceipt,
  receiptCode,
} from './receipt-allocation.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This receipt was not found.';

const RECEIPT_SELECT = {
  id: true,
  code: true,
  amountPaise: true,
  allocatedPaise: true,
  receivedOn: true,
  method: true,
  reference: true,
  notes: true,
  createdAt: true,
  archivedAt: true,
  voidReason: true,
  client: { select: { id: true, name: true } },
  recordedBy: { select: PERSON_SELECT },
  voidedBy: { select: PERSON_SELECT },
} satisfies Prisma.ReceiptSelect;

type ReceiptRow = Prisma.ReceiptGetPayload<{ select: typeof RECEIPT_SELECT }>;

function toResponse(row: ReceiptRow): ReceiptResponse {
  const { archivedAt, voidReason, voidedBy, receivedOn, createdAt, ...fields } =
    row;
  const voided = archivedAt !== null && voidedBy !== null;
  return {
    ...fields,
    allocatedPaise: voided ? 0 : row.allocatedPaise,
    unallocatedPaise: voided ? 0 : row.amountPaise - row.allocatedPaise,
    receivedOn: fromDbDate(receivedOn) as string,
    createdAt: createdAt.toISOString(),
    voided: voided
      ? {
          reason: voidReason ?? '',
          voidedBy,
          voidedAt: archivedAt.toISOString(),
        }
      : null,
  };
}

/** `RCT-0001` or bare digits → a receipt code; anything else → `null`. */
function codeFromSearch(q: string): number | null {
  const match = /^(?:RCT[-\s]?)?(\d{1,9})$/i.exec(q);
  return match?.[1] ? Number(match[1]) : null;
}

function asInputs(
  allocations: {
    invoiceId: string;
    amountPaise: number;
    tdsPaise?: number | null;
  }[],
): AllocationInput[] {
  return allocations.map((item) => ({
    invoiceId: item.invoiceId,
    amountPaise: item.amountPaise,
    tdsPaise: item.tdsPaise ?? 0,
  }));
}

/**
 * Receipts: money a client paid, allocated to that client's invoices through `payments` (T-859,
 * F-126, D-243). The Owner and Accounts record, allocate and void; a Manager reads their own
 * clients' (`receiptScope`). Allocating and voiding lock the receipt row first (`allocateReceipt`),
 * so two requests at once can never allocate more than the receipt holds. Once an allocation
 * commits, the receipts-basis incentives it earned are raised (`raiseOnPayment`, T-2222a).
 */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incentives: IncentiveRaiseService,
  ) {}

  async list(caller: Caller, query: ListReceiptsQuery): Promise<ReceiptPage> {
    const filters: Prisma.ReceiptWhereInput[] = [receiptScope(caller)];
    if (!query.includeVoided) filters.push({ archivedAt: null });
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.from) filters.push({ receivedOn: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ receivedOn: { lte: toDbDate(query.to) } });
    if (query.unallocated) {
      filters.push({
        archivedAt: null,
        allocatedPaise: { lt: this.prisma.receipt.fields.amountPaise },
      });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const code = codeFromSearch(query.q);
      filters.push({
        OR: [
          { reference: contains },
          { client: { name: contains } },
          ...(code === null ? [] : [{ code }]),
        ],
      });
    }
    const where: Prisma.ReceiptWhereInput = { AND: filters };
    // Totals count only receipts in force, even when voided ones are listed.
    const live: Prisma.ReceiptWhereInput = {
      AND: [where, { archivedAt: null }],
    };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.receipt.findMany({
        where,
        select: RECEIPT_SELECT,
        orderBy: [{ receivedOn: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.receipt.count({ where }),
      this.prisma.receipt.aggregate({
        where: live,
        _sum: { amountPaise: true, allocatedPaise: true },
      }),
    ]);
    const amount = sum._sum.amountPaise ?? 0;
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalAmountPaise: amount,
      totalUnallocatedPaise: amount - (sum._sum.allocatedPaise ?? 0),
    };
  }

  /** A receipt in the caller's scope, voided ones included, or 404. */
  async findOne(caller: Caller, id: string): Promise<ReceiptResponse> {
    const row = await this.prisma.receipt.findFirst({
      where: { AND: [{ id }, receiptScope(caller)] },
      select: RECEIPT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /**
   * Records a receipt for a client and, when the body names `allocations`, allocates it in the same
   * transaction. 404 for a client outside the caller's scope, 400 for a date in the future or an
   * allocation the receipt or an invoice cannot take.
   */
  async create(
    caller: Caller,
    dto: CreateReceiptDto,
    now: Date = new Date(),
  ): Promise<ReceiptResponse> {
    if (dto.receivedOn > indiaDay(now)) {
      throw new BadRequestException(
        "The date received can't be in the future.",
      );
    }
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id: dto.clientId }, invoiceClientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException('This client was not found.');

    const id = await this.prisma.$transaction(async (tx) => {
      const receipt = await tx.receipt.create({
        data: {
          clientId: client.id,
          amountPaise: dto.amountPaise,
          receivedOn: toDbDate(dto.receivedOn),
          method: dto.method,
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          recordedById: caller.id,
        },
        select: { id: true },
      });
      if (dto.allocations?.length) {
        await allocateReceipt(
          tx,
          caller,
          {
            id: receipt.id,
            clientId: client.id,
            receivedOn: dto.receivedOn,
            method: dto.method,
            reference: dto.reference ?? null,
            notes: dto.notes ?? null,
          },
          asInputs(dto.allocations),
        );
      }
      await notifyReceiptPosted(tx, caller, receipt.id);
      return receipt.id;
    });
    if (dto.allocations?.length) {
      await this.incentives.raiseOnPayment(
        caller.agencyId,
        dto.allocations.map((item) => item.invoiceId),
        now,
      );
    }
    return this.findOne(caller, id);
  }

  /**
   * Allocates part of a receipt's unallocated balance to invoices of its client. 404 outside the
   * caller's scope, 409 for a voided receipt or a void invoice, 400 over the balance or an invoice's
   * open balance (see `allocateReceipt`).
   */
  async allocate(
    caller: Caller,
    id: string,
    dto: AllocateReceiptDto,
  ): Promise<ReceiptResponse> {
    const receipt = await this.prisma.receipt.findFirst({
      where: { AND: [{ id }, receiptScope(caller)] },
      select: {
        id: true,
        clientId: true,
        receivedOn: true,
        method: true,
        reference: true,
        notes: true,
      },
    });
    if (!receipt) throw new NotFoundException(NOT_FOUND);
    await this.prisma.$transaction(async (tx) =>
      allocateReceipt(
        tx,
        caller,
        { ...receipt, receivedOn: fromDbDate(receipt.receivedOn) as string },
        asInputs(dto.allocations),
      ),
    );
    await this.incentives.raiseOnPayment(
      caller.agencyId,
      dto.allocations.map((item) => item.invoiceId),
    );
    return this.findOne(caller, id);
  }

  /**
   * Voids a receipt that has no live allocation (reverse them first): sets who, when and why on the
   * receipt. 404 outside the caller's scope, 409 when it is already voided or still allocated.
   */
  async void(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<ReceiptResponse> {
    const receipt = await this.prisma.receipt.findFirst({
      where: { AND: [{ id }, receiptScope(caller)] },
      select: { id: true },
    });
    if (!receipt) throw new NotFoundException(NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockReceipt(tx, id);
      if (!locked) throw new NotFoundException(NOT_FOUND);
      if (locked.archivedAt) {
        throw new ConflictException(
          `${receiptCode(locked.code)} is already voided.`,
        );
      }
      if (locked.allocatedPaise > 0) {
        throw new ConflictException(
          `${receiptCode(locked.code)} is still allocated to invoices. Reverse those payments first.`,
        );
      }
      await tx.receipt.update({
        where: { id },
        data: {
          archivedAt: new Date(),
          voidReason: reason,
          voidedById: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id);
  }
}
