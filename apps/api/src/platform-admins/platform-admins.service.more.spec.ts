import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PlatformAdminsService } from './platform-admins.service.js';

const caller = { id: 'c1', role: 'BOSS' as const, agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const NOW = new Date('2026-11-13T06:00:00Z');

function setup(adminCount = 2, target: Record<string, unknown> | null = null) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(Array.from({ length: adminCount }, (_v, i) => ({ id: `a${i}` }))),
    user: { findFirst: vi.fn().mockResolvedValue(target), update: vi.fn() },
    platformAdminChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'c1', name: 'Deepa', email: 'd@x.test', platformAdmin: true }]) },
    platformAdminChange: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  return { service: new PlatformAdminsService(db as unknown as PrismaService), db, tx };
}

const owner = (over: Record<string, unknown> = {}) => ({ id: 'u2', name: 'Asha', email: 'a@x.test', role: 'BOSS', archivedAt: null, platformAdmin: false, ...over });

describe('every method is for platform admins only', () => {
  it.each([
    ['an Owner of another agency', { ...caller, agencyId: '00000000-0000-4000-8000-0000000000aa' }],
    ['the platform Owner without the admin flag', { ...caller, platformAdmin: false }],
    ['a Manager', { ...caller, role: 'MANAGER' as const }],
  ])('%s gets 403 on list, changes and set before any query', async (_n, c) => {
    const { service, db, tx } = setup();
    await expect(service.list(c)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.changes(c, { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.set(c, 'u2', { platformAdmin: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('list and changes', () => {
  it('offers the active Owners of the platform agency only', async () => {
    const { service, db } = setup();
    expect((await service.list(caller)).items).toHaveLength(1);
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ agencyId: PLATFORM_AGENCY_ID, role: 'BOSS', archivedAt: null });
  });

  it('lists grants and revokes newest first, naming the actor or leaving it null', async () => {
    const { service, db } = setup();
    db.platformAdminChange.findMany.mockResolvedValue([
      { id: 'c1', userId: 'u2', granted: true, note: 'new hire', createdAt: NOW, user: { name: 'Asha' }, actor: { name: 'Deepa' } },
      { id: 'c2', userId: 'u3', granted: false, note: null, createdAt: NOW, user: { name: 'Ravi' }, actor: null },
    ]);
    db.platformAdminChange.count.mockResolvedValue(2);
    const out = await service.changes(caller, { page: 1, pageSize: 10 } as never);
    expect(out.items.map((i) => i.actorName)).toEqual(['Deepa', null]);
    expect(out.items[0]).toMatchObject({ userName: 'Asha', granted: true, createdAt: NOW.toISOString() });
    expect(out.total).toBe(2);
  });
});

describe('set', () => {
  it('is 404 for a person who is not in the platform agency', async () => {
    const { service, tx } = setup(2, null);
    await expect(service.set(caller, 'u9', { platformAdmin: true })).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'u9', agencyId: PLATFORM_AGENCY_ID });
  });

  it('refuses a change that changes nothing, in words that say which way', async () => {
    const a = setup(2, owner({ platformAdmin: true }));
    await expect(a.service.set(caller, 'u2', { platformAdmin: true })).rejects.toThrow('already a platform admin');
    const b = setup(2, owner());
    await expect(b.service.set(caller, 'u2', { platformAdmin: false })).rejects.toThrow('is not a platform admin');
  });

  it('grants only to an active Owner of the platform agency, and logs it with the actor and the note', async () => {
    const bad = setup(2, owner({ role: 'MANAGER' }));
    await expect(bad.service.set(caller, 'u2', { platformAdmin: true })).rejects.toThrow('active Owner');
    const archived = setup(2, owner({ archivedAt: NOW }));
    await expect(archived.service.set(caller, 'u2', { platformAdmin: true })).rejects.toBeInstanceOf(ConflictException);
    const ok = setup(1, owner());
    const out = await ok.service.set(caller, 'u2', { platformAdmin: true, note: 'on call' });
    expect(ok.tx.user.update).toHaveBeenCalledWith({ where: { id: 'u2' }, data: { platformAdmin: true } });
    expect(ok.tx.platformAdminChange.create).toHaveBeenCalledWith({ data: { userId: 'u2', actorId: 'c1', granted: true, note: 'on call' } });
    expect(out).toEqual({ id: 'u2', name: 'Asha', email: 'a@x.test', platformAdmin: true });
    await ok.service.set(caller, 'u2', { platformAdmin: true });
  });

  it('takes the lock on the admin rows before reading the person, and records no note as null', async () => {
    const { service, tx } = setup(2, owner({ platformAdmin: true }));
    await service.set(caller, 'u2', { platformAdmin: false });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.user.findFirst.mock.invocationCallOrder[0]);
    expect(tx.platformAdminChange.create.mock.calls[0][0].data.note).toBeNull();
  });
});
