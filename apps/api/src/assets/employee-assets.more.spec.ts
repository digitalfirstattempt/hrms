import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeAssetsService } from './employee-assets.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
const recruiter = { id: 'rec', role: 'RECRUITER' as const, reportsToId: 'tl', agencyId: AGENCY };
// 13 Nov 2026, 11:30 in India.
const NOW = new Date('2026-11-13T06:00:00Z');
const day = (d: string) => new Date(`${d}T00:00:00Z`);

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1', fromDate: day('2026-11-01'), returnedOn: null, createdAt: NOW, returnedAt: null,
  asset: { id: 'as1', type: 'LAPTOP', tag: 'T-1', serial: 'S1' }, assignedBy: { id: 'boss', name: 'Owner' }, returnedBy: null, ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'as1' }]),
    assetAssignment: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue(row()) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'u1' }) },
    assetAssignment: {
      findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue({ fromDate: day('2026-11-01'), returnedOn: null }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue(row({ returnedOn: day('2026-11-13'), returnedAt: NOW, returnedBy: { id: 'boss', name: 'Owner' } })),
    },
  };
  return { service: new EmployeeAssetsService(db as unknown as PrismaService), db, tx };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('list', () => {
  it('refuses a person who may not read the assets before any lookup, and lets anyone read their own', async () => {
    const { service, db } = setup();
    await expect(service.list(recruiter, 'u1', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.user.findFirst).not.toHaveBeenCalled();
    await service.list(recruiter, 'rec', { page: 1, pageSize: 10 } as never);
    expect(db.user.findFirst.mock.calls[0][0].where.AND[1]).toEqual({});
  });

  it('searches by tag or serial, shows what the person still holds first, and maps the dates', async () => {
    const { service, db } = setup();
    db.assetAssignment.findMany.mockResolvedValue([row(), row({ id: 'a2', returnedOn: day('2026-11-05'), returnedAt: NOW, returnedBy: { id: 'boss', name: 'Owner' } })]);
    const out = await service.list(boss, 'u1', { page: 1, pageSize: 10, q: 't-1' } as never);
    const arg = db.assetAssignment.findMany.mock.calls[0][0];
    expect(arg.where.asset.OR).toHaveLength(2);
    expect(arg.orderBy[0]).toEqual({ returnedOn: { sort: 'asc', nulls: 'first' } });
    expect(out.items[0]).toMatchObject({ fromDate: '2026-11-01', returnedOn: null, returnedAt: null });
    expect(out.items[1]).toMatchObject({ returnedOn: '2026-11-05', returnedAt: NOW.toISOString() });
  });

  it('is 404 for a person outside the caller scope', async () => {
    const { service, db } = setup();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.list(boss, 'u9', { page: 1, pageSize: 10 } as never)).rejects.toThrow('This person was not found.');
  });
});

describe('assign', () => {
  it('is for Owner and Managers only', async () => {
    const { service } = setup();
    await expect(service.assign(recruiter, 'u1', { assetId: 'as1' } as never)).rejects.toThrow('permission to assign assets');
  });

  it('needs an active person in scope, and refuses a day in the future', async () => {
    const { service, db } = setup();
    await service.assign(boss, 'u1', { assetId: 'as1' } as never);
    expect(db.user.findFirst.mock.calls[0][0].where.AND[2]).toEqual({ archivedAt: null });
    await expect(service.assign(boss, 'u1', { assetId: 'as1', fromDate: '2026-11-14' } as never)).rejects.toThrow("can't be in the future");
  });

  it('assigns from today by default, recording who gave it out, with the asset row locked', async () => {
    const { service, tx } = setup();
    await service.assign(boss, 'u1', { assetId: 'as1' } as never);
    expect(tx.assetAssignment.create.mock.calls[0][0].data).toEqual({ assetId: 'as1', userId: 'u1', fromDate: day('2026-11-13'), assignedById: 'boss' });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });

  it('is 404 for an unknown or archived asset, and 409 naming the current holder', async () => {
    const a = setup();
    a.tx.$queryRaw.mockResolvedValue([]);
    await expect(a.service.assign(boss, 'u1', { assetId: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
    const b = setup();
    b.tx.assetAssignment.findFirst.mockResolvedValue({ user: { name: 'Asha' } });
    await expect(b.service.assign(boss, 'u1', { assetId: 'as1' } as never)).rejects.toThrow('already assigned to Asha');
    expect(b.tx.assetAssignment.create).not.toHaveBeenCalled();
  });

  it('a race caught by the unique index is the same kind of 409, other errors pass through', async () => {
    const a = setup();
    a.tx.assetAssignment.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.assign(boss, 'u1', { assetId: 'as1' } as never)).rejects.toThrow('just assigned to someone else');
    const b = setup();
    b.tx.assetAssignment.create.mockRejectedValue(new Error('db'));
    await expect(b.service.assign(boss, 'u1', { assetId: 'as1' } as never)).rejects.toThrow('db');
  });
});

describe('takeBack', () => {
  it('is for Owner and Managers, and reaches an archived person so a leaver laptop can come back', async () => {
    const { service, db } = setup();
    await expect(service.takeBack(recruiter, 'u1', 'a1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await service.takeBack(boss, 'u1', 'a1', {} as never);
    expect(db.user.findFirst.mock.calls[0][0].where.AND).toHaveLength(2);
  });

  it('is 404 for an assignment of someone else, 409 for one already taken back', async () => {
    const a = setup();
    a.db.assetAssignment.findFirst.mockResolvedValue(null);
    await expect(a.service.takeBack(boss, 'u1', 'a9', {} as never)).rejects.toThrow('This assignment was not found.');
    expect(a.db.assetAssignment.findFirst.mock.calls[0][0].where).toEqual({ id: 'a9', userId: 'u1' });
    const b = setup();
    b.db.assetAssignment.findFirst.mockResolvedValue({ fromDate: day('2026-11-01'), returnedOn: day('2026-11-05') });
    await expect(b.service.takeBack(boss, 'u1', 'a1', {} as never)).rejects.toThrow('already taken back');
  });

  it('refuses a return date in the future or before it was assigned, and takes it back today by default', async () => {
    const { service, db } = setup();
    await expect(service.takeBack(boss, 'u1', 'a1', { returnedOn: '2026-11-14' } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.takeBack(boss, 'u1', 'a1', { returnedOn: '2026-10-31' } as never)).rejects.toThrow("can't be before it was assigned");
    const out = await service.takeBack(boss, 'u1', 'a1', {} as never);
    expect(db.assetAssignment.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'a1', userId: 'u1', returnedOn: null }, data: { returnedOn: day('2026-11-13'), returnedById: 'boss' },
    });
    expect(out.returnedBy).toEqual({ id: 'boss', name: 'Owner' });
  });

  it('a second take-back that lost a race finds nothing and is 409', async () => {
    const { service, db } = setup();
    db.assetAssignment.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.takeBack(boss, 'u1', 'a1', {} as never)).rejects.toBeInstanceOf(ConflictException);
  });
});
