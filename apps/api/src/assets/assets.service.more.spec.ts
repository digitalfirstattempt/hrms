import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from './assets.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const tl = { id: 'tl', role: 'TL' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const asset = (over: Record<string, unknown> = {}) => ({ id: 'a1', type: 'LAPTOP', tag: 'T-1', serial: null, notes: null, createdAt: NOW, assignments: [], ...over });

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'a1' }]),
    assetAssignment: { findFirst: vi.fn().mockResolvedValue(null) },
    asset: { update: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    asset: { findMany: vi.fn().mockResolvedValue([asset()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue(asset()) },
  };
  return { service: new AssetsService(db as unknown as PrismaService), db, tx };
}

describe('every method is for those who manage assets', () => {
  it('refuses a TL on list, create and archive before any query', async () => {
    const { service, db, tx } = setup();
    await expect(service.list(tl, { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(tl, { type: 'LAPTOP', tag: 'x' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.archive(tl, 'a1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.asset.findMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('list', () => {
  it('filters by type, by held or free, and by tag or serial, and shows the holder', async () => {
    const { service, db } = setup();
    db.asset.findMany.mockResolvedValue([asset({ assignments: [{ user: { id: 'u1', name: 'Deepa' } }] }), asset({ id: 'a2' })]);
    const out = await service.list(boss, { page: 1, pageSize: 10, type: 'LAPTOP', available: true, q: 't-' } as never);
    const where = db.asset.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ archivedAt: null, type: 'LAPTOP', assignments: { none: { returnedOn: null } } });
    expect(where.OR).toHaveLength(2);
    expect(out.items.map((i) => i.holder)).toEqual([{ id: 'u1', name: 'Deepa' }, null]);
    await service.list(boss, { page: 1, pageSize: 10, available: false } as never);
    expect(db.asset.findMany.mock.calls[1][0].where.assignments).toEqual({ some: { returnedOn: null } });
    await service.list(boss, { page: 1, pageSize: 10 } as never);
    expect(db.asset.findMany.mock.calls[2][0].where).toEqual({ archivedAt: null });
  });
});

describe('create', () => {
  it('refuses a tag already on a live asset, and saves with the creator and null for a missing serial and note', async () => {
    const a = setup();
    a.db.asset.findFirst.mockResolvedValue({ id: 'other' });
    await expect(a.service.create(boss, { type: 'LAPTOP', tag: 'T-1' } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(a.db.asset.findFirst.mock.calls[0][0].where).toEqual({ tag: 'T-1', archivedAt: null });
    const b = setup();
    await b.service.create(boss, { type: 'LAPTOP', tag: 'T-2' } as never);
    expect(b.db.asset.create.mock.calls[0][0].data).toEqual({ type: 'LAPTOP', tag: 'T-2', serial: null, notes: null, createdById: 'boss' });
    await b.service.create(boss, { type: 'PHONE', tag: 'T-3', serial: 'S', notes: 'n' } as never);
    expect(b.db.asset.create.mock.calls[1][0].data).toMatchObject({ serial: 'S', notes: 'n' });
  });

  it('two adds of one tag at once: the unique index gives the same 409, other errors pass through', async () => {
    const a = setup();
    a.db.asset.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(boss, { type: 'LAPTOP', tag: 'T-1' } as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.db.asset.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(boss, { type: 'LAPTOP', tag: 'T-1' } as never)).rejects.toThrow('db');
  });
});

describe('archive', () => {
  it('locks the asset, archives an unheld one and records who', async () => {
    const { service, tx } = setup();
    await service.archive(boss, 'a1');
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.asset.update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { archivedAt: expect.any(Date), archivedById: 'boss' } });
  });

  it('is 404 for an unknown or archived asset and 409 for one someone still holds', async () => {
    const a = setup();
    a.tx.$queryRaw.mockResolvedValue([]);
    await expect(a.service.archive(boss, 'a9')).rejects.toBeInstanceOf(NotFoundException);
    const b = setup();
    b.tx.assetAssignment.findFirst.mockResolvedValue({ id: 'x' });
    await expect(b.service.archive(boss, 'a1')).rejects.toBeInstanceOf(ConflictException);
    expect(b.tx.asset.update).not.toHaveBeenCalled();
  });
});
