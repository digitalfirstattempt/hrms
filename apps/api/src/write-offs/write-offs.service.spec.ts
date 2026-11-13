import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));

import { WriteOffsService } from './write-offs.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, name: 'Deepa', agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, name: 'Mgr', agencyId: AGENCY };
const boss = { id: 'boss', role: 'BOSS' as const, name: 'Owner', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const invoice = { number: 'FA/26-27/0001', clientId: 'c1', clientName: 'Acme', status: 'ISSUED', totalPaise: 100_000, settledPaise: 40_000 };
const woRow = (over: Record<string, unknown> = {}) => ({
  id: 'w1', invoiceId: 'i1', amountPaise: 20_000, reason: 'bad debt', status: 'PENDING', createdAt: NOW, decisionNote: null, decidedAt: null,
  requestedBy: { id: 'acc', name: 'Deepa' }, decidedBy: null, invoice, ...over,
});

function setup(locked: Record<string, unknown> = { number: invoice.number, clientName: 'Acme', status: 'ISSUED', totalPaise: 100_000, settledPaise: 40_000 }) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    invoice: { findFirst: vi.fn().mockResolvedValue({ id: 'i1' }), update: vi.fn(), findUniqueOrThrow: vi.fn().mockResolvedValue({ client: { managerId: 'mgr' } }) },
    invoiceWriteOff: {
      findMany: vi.fn().mockResolvedValue([woRow()]), count: vi.fn().mockResolvedValue(1),
      aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { amountPaise: null } }),
      findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue(woRow()), updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(woRow({ status: 'APPROVED' })),
    },
    invoiceWriteOffChange: { create: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'boss' }, { id: 'mgr' }, { id: 'acc' }]) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    invoice: { findFirst: vi.fn().mockResolvedValue({ id: 'i1' }) },
    invoiceWriteOff: { findFirst: vi.fn().mockResolvedValue({ id: 'w1', invoiceId: 'i1', amountPaise: 20_000, requestedById: 'acc' }) },
  };
  return { service: new WriteOffsService(db as unknown as PrismaService), db, tx };
}

beforeEach(() => created.mockClear());

describe('list', () => {
  it('lists the write-offs of invoices in the caller scope, with the waiting and approved totals over the same search', async () => {
    const { service, tx } = setup();
    tx.invoiceWriteOff.aggregate
      .mockResolvedValueOnce({ _count: { _all: 2 }, _sum: { amountPaise: 30_000 } })
      .mockResolvedValueOnce({ _sum: { amountPaise: 10_000 } });
    const out = await service.list(manager, { page: 1, pageSize: 10, invoiceId: 'i1', q: 'acme', status: 'PENDING' } as never);
    const where = tx.invoiceWriteOff.findMany.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({ status: 'PENDING' });
    const filters = where.AND[0].AND;
    expect(filters[1]).toEqual({ invoiceId: 'i1' });
    expect(filters[2].invoice.OR).toHaveLength(2);
    expect(out).toMatchObject({ pendingCount: 2, pendingPaise: 30_000, approvedPaise: 10_000, total: 1 });
    expect(out.items[0]).toMatchObject({ number: invoice.number, outstandingPaise: 60_000, createdAt: NOW.toISOString(), decidedAt: null });
  });

  it('reports zero totals when nothing matches and applies only the scope without filters', async () => {
    const { service, tx } = setup();
    const out = await service.list(boss, { page: 1, pageSize: 10 } as never);
    expect(tx.invoiceWriteOff.findMany.mock.calls[0][0].where).toEqual({ AND: [{ invoice: { client: { agencyId: AGENCY } } }] });
    expect(out).toMatchObject({ pendingCount: 0, pendingPaise: 0, approvedPaise: 0 });
  });
});

describe('request', () => {
  const dto = { invoiceId: 'i1', amountPaise: 20_000, reason: 'bad debt' } as never;

  it('is 404 for an invoice outside the caller scope, before any lock', async () => {
    const { service, db, tx } = setup();
    db.invoice.findFirst.mockResolvedValue(null);
    await expect(service.request(accounts, dto)).rejects.toThrow('This invoice was not found.');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('is 404 when the invoice is gone or left scope under the lock', async () => {
    const a = setup();
    a.tx.$queryRaw.mockResolvedValue([]);
    await expect(a.service.request(accounts, dto)).rejects.toBeInstanceOf(NotFoundException);
    const b = setup();
    b.tx.invoice.findFirst.mockResolvedValue(null);
    await expect(b.service.request(accounts, dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a void invoice, a paid one, an amount over what is owed and a second waiting request', async () => {
    const voided = setup({ number: 'N', clientName: 'A', status: 'VOID', totalPaise: 1000, settledPaise: 0 });
    await expect(voided.service.request(accounts, dto)).rejects.toThrow('N is void.');
    const paid = setup({ number: 'N', clientName: 'A', status: 'ISSUED', totalPaise: 1000, settledPaise: 1000 });
    await expect(paid.service.request(accounts, dto)).rejects.toThrow('paid in full');
    const over = setup();
    await expect(over.service.request(accounts, { ...(dto as object), amountPaise: 60_001 } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(over.service.request(accounts, { ...(dto as object), amountPaise: 60_001 } as never)).rejects.toThrow(/still owes/);
    const open = setup();
    open.tx.invoiceWriteOff.findFirst.mockResolvedValue({ id: 'other' });
    await expect(open.service.request(accounts, dto)).rejects.toThrow('already has a write-off waiting');
    expect(open.tx.invoiceWriteOff.create).not.toHaveBeenCalled();
  });

  it('allows a write-off of exactly what is owed', async () => {
    const { service } = setup();
    await expect(service.request(accounts, { ...(dto as object), amountPaise: 60_000 } as never)).resolves.toBeDefined();
  });

  it('records the request with the caller as requester, a first PENDING log row, and tells the Owners and the client Manager but not the caller', async () => {
    const { service, tx } = setup();
    await service.request(accounts, dto);
    expect(tx.invoiceWriteOff.create.mock.calls[0][0].data).toEqual({
      invoiceId: 'i1', amountPaise: 20_000, reason: 'bad debt', requestedById: 'acc',
      changes: { create: { fromStatus: null, toStatus: 'PENDING', note: 'bad debt', changedById: 'acc' } },
    });
    expect(tx.user.findMany.mock.calls[0][0].where).toMatchObject({ agencyId: AGENCY, archivedAt: null, OR: [{ role: 'BOSS' }, { id: 'mgr' }] });
    const rows = created.mock.calls[0][1];
    expect(rows.map((r: { userId: string }) => r.userId)).toEqual(['boss', 'mgr']);
    expect(rows[0]).toMatchObject({ kind: 'WRITE_OFF_ASKED' });
    expect(rows[0].message).toContain('Deepa asked to write off');
  });

  it('answers a lost race on the one-pending index with the same 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.invoiceWriteOff.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.request(accounts, dto)).rejects.toThrow('already has a write-off waiting');
    const b = setup();
    b.tx.invoiceWriteOff.create.mockRejectedValue(new Error('db'));
    await expect(b.service.request(accounts, dto)).rejects.toThrow('db');
  });
});

describe('approve and reject', () => {
  it('is 404 for a write-off whose invoice is outside the caller scope', async () => {
    const { service, db } = setup();
    db.invoiceWriteOff.findFirst.mockResolvedValue(null);
    await expect(service.approve(manager, 'w1', {} as never)).rejects.toThrow('This write-off was not found.');
  });

  it('forbids anyone but the Owner from deciding a write-off they asked for', async () => {
    const { service, db } = setup();
    db.invoiceWriteOff.findFirst.mockResolvedValue({ id: 'w1', invoiceId: 'i1', amountPaise: 20_000, requestedById: 'mgr' });
    await expect(service.approve(manager, 'w1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reject(manager, 'w1', { note: 'x' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.approve(boss, 'w1', {} as never)).resolves.toBeDefined();
  });

  it('approval settles the amount on the invoice (settled and offset), logs the step and tells the requester', async () => {
    const { service, tx } = setup();
    await service.approve(manager, 'w1', { note: 'ok' } as never);
    expect(tx.invoiceWriteOff.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'w1', status: 'PENDING' },
      data: { status: 'APPROVED', decisionNote: 'ok', decidedById: 'mgr' },
    });
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: 'i1' },
      data: { settledPaise: { increment: 20_000 }, offsetPaise: { increment: 20_000 } },
    });
    expect(tx.invoiceWriteOffChange.create.mock.calls[0][0].data).toEqual({ writeOffId: 'w1', fromStatus: 'PENDING', toStatus: 'APPROVED', note: 'ok', changedById: 'mgr' });
    const rows = created.mock.calls[0][1];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'acc', kind: 'WRITE_OFF_DECIDED' });
    expect(rows[0].message).toContain('Mgr approved the write-off');
  });

  it('approval with no note records a null note', async () => {
    const { service, tx } = setup();
    await service.approve(manager, 'w1', {} as never);
    expect(tx.invoiceWriteOff.updateMany.mock.calls[0][0].data.decisionNote).toBeNull();
  });

  it('rejection changes no money, records the reason and says rejected', async () => {
    const { service, tx } = setup();
    tx.invoiceWriteOff.findUniqueOrThrow.mockResolvedValue(woRow({ status: 'REJECTED' }));
    await service.reject(manager, 'w1', { note: 'collect it' } as never);
    expect(tx.invoice.update).not.toHaveBeenCalled();
    expect(created.mock.calls[0][1][0].message).toContain('rejected');
  });

  it('is 409 when it was already decided, when the invoice went void, or when it now owes less', async () => {
    const decided = setup();
    decided.tx.invoiceWriteOff.updateMany.mockResolvedValue({ count: 0 });
    await expect(decided.service.approve(manager, 'w1', {} as never)).rejects.toThrow('already decided');
    const voided = setup({ number: 'N', clientName: 'A', status: 'VOID', totalPaise: 100_000, settledPaise: 0 });
    await expect(voided.service.approve(manager, 'w1', {} as never)).rejects.toThrow('is void; reject');
    const less = setup({ number: 'N', clientName: 'A', status: 'ISSUED', totalPaise: 100_000, settledPaise: 90_000 });
    await expect(less.service.approve(manager, 'w1', {} as never)).rejects.toBeInstanceOf(ConflictException);
    expect(less.tx.invoice.update).not.toHaveBeenCalled();
    expect(less.tx.invoiceWriteOffChange.create).not.toHaveBeenCalled();
  });

  it('tells nobody when the Owner decides their own request', async () => {
    const { service, db, tx } = setup();
    db.invoiceWriteOff.findFirst.mockResolvedValue({ id: 'w1', invoiceId: 'i1', amountPaise: 20_000, requestedById: 'boss' });
    tx.invoiceWriteOff.findUniqueOrThrow.mockResolvedValue(woRow({ status: 'APPROVED', requestedBy: { id: 'boss', name: 'Owner' } }));
    await service.approve(boss, 'w1', {} as never);
    expect(created.mock.calls[0][1]).toEqual([]);
  });
});

describe('cancel', () => {
  it('lets only the requester withdraw it, and sends no notice', async () => {
    const { service, db, tx } = setup();
    await expect(service.cancel(boss, 'w1')).rejects.toBeInstanceOf(ForbiddenException);
    tx.invoiceWriteOff.findUniqueOrThrow.mockResolvedValue(woRow({ status: 'CANCELLED' }));
    const out = await service.cancel(accounts, 'w1');
    expect(out.status).toBe('CANCELLED');
    expect(tx.invoice.update).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
    db.invoiceWriteOff.findFirst.mockResolvedValue(null);
    await expect(service.cancel(accounts, 'w1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
