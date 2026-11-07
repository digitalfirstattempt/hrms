import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PaymentMethod } from '@fa/shared';
import { invoiceScope } from '../common/data-scope.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { fromDbDate, sentenceDay, toDbDate } from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from './rupees.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

export type AllocationInput = {
  invoiceId: string;
  amountPaise: number;
  tdsPaise: number;
};

/** The receipt an allocation is made from; the caller has just created it or read it in scope. */
export type ReceiptHead = {
  id: string;
  clientId: string;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
};

type LockedReceipt = {
  code: number;
  amountPaise: number;
  allocatedPaise: number;
  archivedAt: Date | null;
};

type LockedInvoice = {
  id: string;
  number: string;
  clientId: string;
  status: 'ISSUED' | 'VOID';
  invoiceDate: Date;
  totalPaise: number;
  settledPaise: number;
};

export function receiptCode(code: number): string {
  return `RCT-${String(code).padStart(4, '0')}`;
}

/**
 * Takes the row lock every receipt write starts with (T-859, D-243). The order is always receipt,
 * then invoices (by id): allocate, reverse and void all follow it, so two of them never wait on
 * each other's second lock.
 */
export async function lockReceipt(
  tx: Tx,
  id: string,
): Promise<LockedReceipt | null> {
  const [row] = await tx.$queryRaw<LockedReceipt[]>`
    SELECT "code", "amountPaise", "allocatedPaise", "archivedAt" FROM "receipts"
    WHERE "id" = ${id} FOR UPDATE`;
  return row ?? null;
}

/**
 * Allocates a receipt's cash (and TDS) to invoices of its client, in the caller's transaction (T-859,
 * D-243). Locks the receipt, then the invoices in id order, and refuses an amount over the receipt's
 * unallocated balance or over an invoice's open balance (cash + TDS), a void invoice, another
 * client's invoice and a receipt dated before the invoice. Writes one `payments` row per item,
 * raises `invoices.settledPaise` and `receipts.allocatedPaise`. Returns the new payment ids.
 */
export async function allocateReceipt(
  tx: Tx,
  caller: Caller,
  receipt: ReceiptHead,
  items: AllocationInput[],
): Promise<string[]> {
  const ids = items.map((item) => item.invoiceId);
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException('Name each invoice only once.');
  }
  const visible = await tx.invoice.count({
    where: { AND: [{ id: { in: ids } }, invoiceScope(caller)] },
  });
  if (visible !== ids.length) {
    throw new NotFoundException('This invoice was not found.');
  }
  const locked = await lockReceipt(tx, receipt.id);
  if (!locked) throw new NotFoundException('This receipt was not found.');
  if (locked.archivedAt) {
    throw new ConflictException(
      `${receiptCode(locked.code)} is voided. It can't be allocated.`,
    );
  }
  const invoices = await tx.$queryRaw<LockedInvoice[]>`
    SELECT "id", "number", "clientId", "status", "invoiceDate", "totalPaise", "settledPaise"
    FROM "invoices" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
  const byId = new Map(invoices.map((invoice) => [invoice.id, invoice]));

  let cash = 0;
  for (const item of items) {
    const invoice = byId.get(item.invoiceId);
    if (!invoice) throw new NotFoundException('This invoice was not found.');
    const { number } = invoice;
    if (invoice.clientId !== receipt.clientId) {
      throw new BadRequestException(
        `${number} belongs to a different client than this receipt.`,
      );
    }
    if (invoice.status === 'VOID') {
      throw new ConflictException(
        `${number} is void. A payment can't be recorded against it.`,
      );
    }
    const invoiceDay = fromDbDate(invoice.invoiceDate);
    if (receipt.receivedOn < invoiceDay) {
      throw new BadRequestException(
        `The date received can't be before the invoice date (${sentenceDay(invoiceDay)}).`,
      );
    }
    const due = invoice.totalPaise - invoice.settledPaise;
    if (due === 0) {
      throw new BadRequestException(`${number} is already paid in full.`);
    }
    if (item.amountPaise + item.tdsPaise > due) {
      throw new BadRequestException(
        `This is more than the ${formatRupees(due)} still due on ${number}. The payment and TDS together can be at most that.`,
      );
    }
    cash += item.amountPaise;
  }
  const free = locked.amountPaise - locked.allocatedPaise;
  if (cash > free) {
    throw new BadRequestException(
      `This is more than the ${formatRupees(free)} still unallocated on ${receiptCode(locked.code)}.`,
    );
  }

  const paymentIds: string[] = [];
  for (const item of items) {
    const payment = await tx.payment.create({
      data: {
        invoiceId: item.invoiceId,
        receiptId: receipt.id,
        amountPaise: item.amountPaise,
        tdsPaise: item.tdsPaise,
        receivedOn: toDbDate(receipt.receivedOn),
        method: receipt.method,
        reference: receipt.reference,
        notes: receipt.notes,
        recordedById: caller.id,
      },
      select: { id: true },
    });
    paymentIds.push(payment.id);
    await tx.invoice.update({
      where: { id: item.invoiceId },
      data: { settledPaise: { increment: item.amountPaise + item.tdsPaise } },
      select: { id: true },
    });
  }
  await tx.receipt.update({
    where: { id: receipt.id },
    data: { allocatedPaise: { increment: cash } },
    select: { id: true },
  });
  return paymentIds;
}
