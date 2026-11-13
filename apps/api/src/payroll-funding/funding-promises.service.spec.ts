import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { FundingPromisesService, MAX_LIVE_PROMISES } from './funding-promises.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, reportsToId: 'mgr', agencyId: AGENCY };
const mgr = { id: 'mgr', role: 'MANAGER' as const, reportsToId: 'boss', agencyId: AGENCY };
const recruiter = { id: 'rec', role: 'RECRUITER' as const, reportsToId: 'tl', agencyId: AGENCY };
// 13 Nov 2026, 11:30 in India.
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({
  id: 'p1', clientId: 'c1', month: new Date('2026-11-01T00:00:00Z'), amountPaise: 500_000, expectedOn: new Date('2026-11-20T00:00:00Z'), note: null,
  createdAt: NOW, archivedAt: null, createdBy: { name: 'Deepa' }, ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
    clientFundingPromise: { count: vi.fn().mockResolvedValue(0), create: vi.fn().mockResolvedValue(row()) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    clientFundingPromise: {
      findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue({ id: 'p1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue(row({ archivedAt: NOW })),
    },
  };
  return { service: new FundingPromisesService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  it("lists one month's promises of the clients the caller may see", async () => {
    const { service, db } = setup();
    const out = await service.list(mgr, { month: '2026-11', clientId: 'c1', page: 1, pageSize: 10 } as never);
    const and = db.clientFundingPromise.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ client: { managerId: 'mgr' } });
    expect(and[1]).toEqual({ month: new Date('2026-11-01T00:00:00Z') });
    expect(and[2]).toEqual({ clientId: 'c1' });
    expect(out.items[0]).toMatchObject({ month: '2026-11', expectedOn: '2026-11-20', createdByName: 'Deepa', archivedAt: null });
    await service.list(accounts, { month: '2026-11', page: 1, pageSize: 10 } as never);
    expect(db.clientFundingPromise.findMany.mock.calls[1][0].where.AND[2]).toEqual({});
  });

  it('a Recruiter sees no client, so no promise', async () => {
    const { service, db } = setup();
    await service.list(recruiter, { month: '2026-11', page: 1, pageSize: 10 } as never);
    expect(JSON.stringify(db.clientFundingPromise.findMany.mock.calls[0][0].where.AND[0])).toContain('"in":[]');
  });
});

describe('create', () => {
  const dto = { clientId: 'c1', month: '2026-11', amountPaise: 500_000, expectedOn: '2026-11-20', note: 'cheque' } as never;

  it('refuses a promised day in the past and accepts today', async () => {
    const { service, db } = setup();
    await expect(service.create(accounts, { ...(dto as object), expectedOn: '2026-11-12' } as never, NOW)).rejects.toThrow('cannot be in the past');
    expect(db.client.findFirst).not.toHaveBeenCalled();
    await expect(service.create(accounts, { ...(dto as object), expectedOn: '2026-11-13' } as never, NOW)).resolves.toBeDefined();
  });

  it('is 404 for a client outside the scope or archived', async () => {
    const { service, db } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.create(accounts, dto, NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.client.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
  });

  it('locks the client, caps live promises per client and month, and records the caller as the author', async () => {
    const { service, tx } = setup();
    const out = await service.create(accounts, { ...(dto as object), month: '2026-11', note: undefined } as never, NOW);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.clientFundingPromise.count.mock.calls[0][0].where).toEqual({ clientId: 'c1', month: new Date('2026-11-01T00:00:00Z'), archivedAt: null });
    expect(tx.clientFundingPromise.create.mock.calls[0][0].data).toEqual({
      clientId: 'c1', month: new Date('2026-11-01T00:00:00Z'), amountPaise: 500_000, expectedOn: new Date('2026-11-20T00:00:00Z'), note: null, createdById: 'acc',
    });
    expect(out.id).toBe('p1');
    tx.clientFundingPromise.count.mockResolvedValue(MAX_LIVE_PROMISES);
    await expect(service.create(accounts, dto, NOW)).rejects.toBeInstanceOf(ConflictException);
  });

  it('is 404 when the client was archived between the check and the lock', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.create(accounts, dto, NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.clientFundingPromise.create).not.toHaveBeenCalled();
  });
});

describe('cancel', () => {
  it('stamps archivedAt and who instead of deleting, for a live promise of a client in scope', async () => {
    const { service, db } = setup();
    const out = await service.cancel(accounts, 'p1');
    expect(db.clientFundingPromise.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', archivedAt: null }, data: { archivedAt: expect.any(Date), archivedById: 'acc' } });
    expect(out.archivedAt).toBe(NOW.toISOString());
  });

  it('is 404 for a promise outside the scope or already cancelled, and 409 when a racing request cancelled it first', async () => {
    const a = setup();
    a.db.clientFundingPromise.findFirst.mockResolvedValue(null);
    await expect(a.service.cancel(accounts, 'p9')).rejects.toThrow('This promise was not found.');
    expect(a.db.clientFundingPromise.findFirst.mock.calls[0][0].where.AND[1]).toEqual({ archivedAt: null });
    const b = setup();
    b.db.clientFundingPromise.updateMany.mockResolvedValue({ count: 0 });
    await expect(b.service.cancel(accounts, 'p1')).rejects.toThrow('already cancelled');
  });
});
