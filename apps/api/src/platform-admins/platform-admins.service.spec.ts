import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { PlatformAdminsService } from './platform-admins.service.js';

const caller = {
  id: 'c1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};

/**
 * A prisma stand-in: `adminRows` is what the locked `platformAdmin = true` read returns. The first row is the target
 * (`c1`); pass `archived` to mark the other rows as archived admins.
 */
function serviceWith(
  adminRows: number,
  target: Record<string, unknown> | null,
  archived = false,
) {
  const update = vi.fn();
  const create = vi.fn();
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(
      Array.from({ length: adminRows }, (_, i) => ({
        id: i === 0 ? 'c1' : `a${i}`,
        archivedAt: archived && i > 0 ? new Date('2026-01-01') : null,
      })),
    ),
    user: { findFirst: vi.fn().mockResolvedValue(target), update },
    platformAdminChange: { create },
  };
  const prisma = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
  return {
    service: new PlatformAdminsService(prisma as never),
    update,
    create,
    tx,
  };
}

const admin = {
  id: 'c1',
  name: 'Deepa',
  email: 'd@example.test',
  role: 'BOSS',
  archivedAt: null,
  platformAdmin: true,
};

const plain = {
  id: 'u2',
  name: 'Deepa',
  email: 'd2@example.test',
  role: 'BOSS',
  archivedAt: null,
  platformAdmin: false,
};

describe('PlatformAdminsService', () => {
  it('refuses removing the last platform admin and writes nothing', async () => {
    const { service, update, create } = serviceWith(1, admin);
    await expect(
      service.set(caller, 'c1', { platformAdmin: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('removes an admin while another remains and logs it', async () => {
    const { service, update, create } = serviceWith(2, admin);
    await service.set(caller, 'c1', { platformAdmin: false, note: 'left' });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { platformAdmin: false },
    });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'c1', actorId: 'c1', granted: false, note: 'left' },
    });
  });

  it('refuses a caller who is not a platform admin before any query', async () => {
    const { service } = serviceWith(2, admin);
    await expect(
      service.set({ ...caller, platformAdmin: false }, 'c1', {
        platformAdmin: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses removing the last active admin when the only other admin is archived', async () => {
    const { service, update, create } = serviceWith(2, admin, true);
    await expect(
      service.set(caller, 'c1', { platformAdmin: false }),
    ).rejects.toMatchObject({
      message: 'There must be at least one platform admin.',
    });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('locks the admin rows and reads the archive flag with them', async () => {
    const { service, tx } = serviceWith(2, admin);
    await service.set(caller, 'c1', { platformAdmin: false });
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('"archivedAt"');
    expect(sql).toContain('FOR UPDATE');
  });

  it('grants an active Owner, writes the audit row and returns the person', async () => {
    const { service, update, create, tx } = serviceWith(1, plain);
    const out = await service.set(caller, 'u2', {
      platformAdmin: true,
      note: 'Onboarding',
    });
    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'u2', agencyId: PLATFORM_AGENCY_ID },
      select: expect.objectContaining({ role: true, archivedAt: true }),
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u2' },
      data: { platformAdmin: true },
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 'u2',
        actorId: 'c1',
        granted: true,
        note: 'Onboarding',
      },
    });
    expect(out).toEqual({
      id: 'u2',
      name: 'Deepa',
      email: 'd2@example.test',
      platformAdmin: true,
    });
  });

  it('stores a null note when none is sent', async () => {
    const { service, create } = serviceWith(1, plain);
    await service.set(caller, 'u2', { platformAdmin: true });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'u2', actorId: 'c1', granted: true, note: null },
    });
  });

  it('refuses a grant to a non-Owner with no write', async () => {
    const { service, update, create } = serviceWith(1, {
      ...plain,
      role: 'RECRUITER',
    });
    await expect(
      service.set(caller, 'u2', { platformAdmin: true }),
    ).rejects.toMatchObject({
      message:
        'Only an active Owner of the platform agency can be a platform admin.',
    });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a grant to an archived Owner', async () => {
    const { service, update } = serviceWith(1, {
      ...plain,
      archivedAt: new Date('2026-01-01'),
    });
    await expect(
      service.set(caller, 'u2', { platformAdmin: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a grant to someone who is already an admin', async () => {
    const { service, update } = serviceWith(2, admin);
    await expect(
      service.set(caller, 'c1', { platformAdmin: true }),
    ).rejects.toMatchObject({
      message: 'This person is already a platform admin.',
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a revoke for someone who is not an admin', async () => {
    const { service, update } = serviceWith(2, plain);
    await expect(
      service.set(caller, 'u2', { platformAdmin: false }),
    ).rejects.toMatchObject({
      message: 'This person is not a platform admin.',
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('answers 404 for a person outside the platform agency and writes nothing', async () => {
    const { service, update, create } = serviceWith(2, null);
    await expect(
      service.set(caller, 'other', { platformAdmin: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('PlatformAdminsService reads', () => {
  const outsider = { ...caller, platformAdmin: false };

  function readService() {
    const user = { findMany: vi.fn().mockResolvedValue([]) };
    const platformAdminChange = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    return {
      service: new PlatformAdminsService({
        user,
        platformAdminChange,
      } as never),
      user,
      platformAdminChange,
    };
  }

  it('list refuses a non-platform caller before any query', async () => {
    const { service, user } = readService();
    await expect(service.list(outsider)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(user.findMany).not.toHaveBeenCalled();
  });

  it('list returns only active platform-agency Owners ordered by name then id', async () => {
    const { service, user } = readService();
    const rows = [
      { id: 'u1', name: 'Deepa', email: 'a@example.test', platformAdmin: true },
    ];
    user.findMany.mockResolvedValue(rows);
    await expect(service.list(caller)).resolves.toEqual({ items: rows });
    expect(user.findMany).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID, role: 'BOSS', archivedAt: null },
      select: { id: true, name: true, email: true, platformAdmin: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  });

  it('list returns an empty array when there are no admins', async () => {
    const { service } = readService();
    await expect(service.list(caller)).resolves.toEqual({ items: [] });
  });

  it('changes refuses a non-platform caller before any query', async () => {
    const { service, platformAdminChange } = readService();
    await expect(
      service.changes(outsider, { page: 1, pageSize: 20 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(platformAdminChange.findMany).not.toHaveBeenCalled();
    expect(platformAdminChange.count).not.toHaveBeenCalled();
  });

  it('changes maps rows and returns a null actor name when the actor is gone', async () => {
    const { service, platformAdminChange } = readService();
    platformAdminChange.findMany.mockResolvedValue([
      {
        id: 'x1',
        userId: 'u1',
        granted: true,
        note: 'n',
        createdAt: new Date('2026-12-01T10:00:00Z'),
        user: { name: 'Deepa' },
        actor: { name: 'Asha' },
      },
      {
        id: 'x2',
        userId: 'u1',
        granted: false,
        note: null,
        createdAt: new Date('2026-11-01T10:00:00Z'),
        user: { name: 'Deepa' },
        actor: null,
      },
    ]);
    platformAdminChange.count.mockResolvedValue(2);
    const out = await service.changes(caller, { page: 1, pageSize: 20 });
    expect(out.total).toBe(2);
    expect(out.page).toBe(1);
    expect(out.pageSize).toBe(20);
    expect(out.items[0]).toEqual({
      id: 'x1',
      userId: 'u1',
      userName: 'Deepa',
      actorName: 'Asha',
      granted: true,
      note: 'n',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    expect(out.items[1].actorName).toBeNull();
  });

  it('changes pages newest first with an id tiebreak', async () => {
    const { service, platformAdminChange } = readService();
    await service.changes(caller, { page: 2, pageSize: 25 });
    expect(platformAdminChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 25,
        take: 25,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(platformAdminChange.count).toHaveBeenCalledWith();
  });

  it('changes past the last page returns no items and keeps the total', async () => {
    const { service, platformAdminChange } = readService();
    platformAdminChange.count.mockResolvedValue(40);
    const out = await service.changes(caller, { page: 9, pageSize: 20 });
    expect(out.items).toEqual([]);
    expect(out.total).toBe(40);
  });
});

describe('PlatformAdminsService extra rules (r2-22)', () => {
  const tenantAdmin = {
    id: 'c9',
    role: 'BOSS' as const,
    agencyId: 'tenant-agency-1',
    platformAdmin: true,
  };

  it('refuses a platformAdmin flag held by a tenant-agency Owner on list, changes and set', async () => {
    const user = { findMany: vi.fn() };
    const platformAdminChange = { findMany: vi.fn(), count: vi.fn() };
    const $queryRaw = vi.fn();
    const $transaction = vi.fn();
    const service = new PlatformAdminsService({
      user,
      platformAdminChange,
      $queryRaw,
      $transaction,
    } as never);
    await expect(service.list(tenantAdmin)).rejects.toMatchObject({
      message: 'You do not have permission to do this.',
    });
    await expect(
      service.changes(tenantAdmin, { page: 1, pageSize: 20 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.set(tenantAdmin, 'u2', { platformAdmin: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(user.findMany).not.toHaveBeenCalled();
    expect(platformAdminChange.findMany).not.toHaveBeenCalled();
    expect(platformAdminChange.count).not.toHaveBeenCalled();
    expect($queryRaw).not.toHaveBeenCalled();
    expect($transaction).not.toHaveBeenCalled();
  });

  it('refuses a platform-agency non-Owner flagged as admin (flag alone is not enough)', async () => {
    const { service, tx } = serviceWith(2, admin);
    await expect(
      service.set({ ...caller, role: 'MANAGER' as never }, 'c1', {
        platformAdmin: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('writes a grant even when the admin lock returns no rows', async () => {
    const { service, update, create, tx } = serviceWith(0, plain);
    const out = await service.set(caller, 'u2', { platformAdmin: true });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u2' },
      data: { platformAdmin: true },
    });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'u2', actorId: 'c1', granted: true, note: null },
    });
    expect(out).toEqual({
      id: 'u2',
      name: 'Deepa',
      email: 'd2@example.test',
      platformAdmin: true,
    });
  });

  it('keeps an empty-string note as written, only null or undefined becomes null', async () => {
    const { service, create } = serviceWith(1, plain);
    await service.set(caller, 'u2', { platformAdmin: true, note: '' });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'u2', actorId: 'c1', granted: true, note: '' },
    });
  });

  it('lets an admin remove their own flag while another active admin remains', async () => {
    const { service, update, create } = serviceWith(2, admin);
    const out = await service.set(caller, 'c1', { platformAdmin: false });
    expect(out.platformAdmin).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('lets an admin revoke another admin when the caller is the remaining active one', async () => {
    // lock rows: c1 (the caller, active) and a1 (the target, archived or not); the target is a1
    const { service, update } = serviceWith(2, { ...admin, id: 'a1' });
    await service.set(caller, 'a1', { platformAdmin: false });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { platformAdmin: false },
    });
  });

  it('propagates a failed audit-row write unchanged after the flag update was attempted', async () => {
    const { service, update, create } = serviceWith(1, plain);
    const boom = new Error('db');
    create.mockRejectedValue(boom);
    await expect(
      service.set(caller, 'u2', { platformAdmin: true }),
    ).rejects.toBe(boom);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0],
    );
  });

  it('looks up the target inside the platform agency only', async () => {
    const { service, tx } = serviceWith(1, plain);
    await service.set(caller, 'u2', { platformAdmin: true });
    expect(tx.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u2', agencyId: PLATFORM_AGENCY_ID },
      }),
    );
  });

  it('list is capped at 100 with no paging fields on the response', async () => {
    const user = { findMany: vi.fn().mockResolvedValue([]) };
    const service = new PlatformAdminsService({ user } as never);
    const out = await service.list(caller);
    expect(Object.keys(out)).toEqual(['items']);
    const args = user.findMany.mock.calls[0][0];
    expect(args.take).toBe(100);
    expect(args).not.toHaveProperty('skip');
  });

  it('changes keeps the name of a person since archived (no archive filter on the audit view)', async () => {
    const platformAdminChange = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'x1',
          userId: 'u1',
          granted: false,
          note: null,
          createdAt: new Date('2026-12-01T10:00:00Z'),
          user: { name: 'Deepa' },
          actor: { name: 'Asha' },
        },
      ]),
      count: vi.fn().mockResolvedValue(1),
    };
    const service = new PlatformAdminsService({ platformAdminChange } as never);
    const out = await service.changes(caller, { page: 1, pageSize: 20 });
    expect(out.items[0].userName).toBe('Deepa');
    const args = platformAdminChange.findMany.mock.calls[0][0];
    expect(args).not.toHaveProperty('where');
    expect(args.select.user).toEqual({ select: { name: true } });
  });
});
