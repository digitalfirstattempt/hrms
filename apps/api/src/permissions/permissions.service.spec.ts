import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PERMISSION_MODULE_KEYS, permissionActionsOf } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PermissionsService } from './permissions.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const caller = { id: 'owner-1', agencyId: AGENCY };
const PAGE = { page: 2, pageSize: 10 };
const NOW = new Date('2026-11-13T06:00:00Z');

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ role: 'MANAGER' }]),
    $executeRaw: vi.fn(),
    permissionOverride: {
      findFirst: vi.fn().mockResolvedValue(null),
      delete: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    permissionChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
    permissionOverride: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    permissionChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  return { service: new PermissionsService(db as unknown as PrismaService), db, tx };
}

describe('can', () => {
  it('always lets the Owner through without reading any override', async () => {
    const { service, db } = setup();
    expect(await service.can({ id: 'o', role: 'BOSS', agencyId: AGENCY }, 'clients', 'edit')).toBe(true);
    expect(db.permissionOverride.findMany).not.toHaveBeenCalled();
  });

  it('reads only this agency overrides for the person role or the person', async () => {
    const { service, db } = setup();
    await service.can({ id: 'u1', role: 'TL', agencyId: AGENCY }, 'clients', 'view');
    expect(db.permissionOverride.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      module: 'clients',
      action: 'view',
      OR: [{ role: 'TL' }, { userId: 'u1' }],
    });
  });

  it('uses the role default with no override', async () => {
    const { service } = setup();
    expect(await service.can({ id: 'u1', role: 'MANAGER', agencyId: AGENCY }, 'clients', 'edit')).toBe(true);
    expect(await service.can({ id: 'u1', role: 'TL', agencyId: AGENCY }, 'clients', 'edit')).toBe(false);
  });

  it('lets a role GRANT open the action and a role DENY close it', async () => {
    const { service, db } = setup();
    db.permissionOverride.findMany.mockResolvedValue([{ role: 'TL', userId: null, effect: 'GRANT' }]);
    expect(await service.can({ id: 'u1', role: 'TL', agencyId: AGENCY }, 'clients', 'edit')).toBe(true);
    db.permissionOverride.findMany.mockResolvedValue([{ role: 'MANAGER', userId: null, effect: 'DENY' }]);
    expect(await service.can({ id: 'u1', role: 'MANAGER', agencyId: AGENCY }, 'clients', 'edit')).toBe(false);
  });

  it('lets a personal override beat the role override', async () => {
    const { service, db } = setup();
    db.permissionOverride.findMany.mockResolvedValue([
      { role: 'MANAGER', userId: null, effect: 'DENY' },
      { role: null, userId: 'u1', effect: 'GRANT' },
    ]);
    expect(await service.can({ id: 'u1', role: 'MANAGER', agencyId: AGENCY }, 'clients', 'edit')).toBe(true);
  });
});

describe('mine', () => {
  it('answers every enforced action for the Owner as allowed, with no query', async () => {
    const { service, db } = setup();
    const out = await service.mine({ id: 'o', role: 'BOSS', agencyId: AGENCY });
    const expected = PERMISSION_MODULE_KEYS.reduce((n, m) => n + permissionActionsOf(m).length, 0);
    expect(out.items).toHaveLength(expected);
    expect(out.items.every((i) => i.allowed)).toBe(true);
    expect(db.permissionOverride.findMany).not.toHaveBeenCalled();
  });

  it('applies the caller overrides to the defaults in one query scoped to the agency', async () => {
    const { service, db } = setup();
    db.permissionOverride.findMany.mockResolvedValue([
      { role: 'TL', userId: null, module: 'clients', action: 'edit', effect: 'GRANT' },
      { role: null, userId: 'u1', module: 'clients', action: 'view', effect: 'DENY' },
    ]);
    const out = await service.mine({ id: 'u1', role: 'TL', agencyId: AGENCY });
    expect(db.permissionOverride.findMany).toHaveBeenCalledTimes(1);
    expect(db.permissionOverride.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      OR: [{ role: 'TL' }, { userId: 'u1' }],
    });
    const find = (m: string, a: string) => out.items.find((i) => i.module === m && i.action === a)?.allowed;
    expect(find('clients', 'edit')).toBe(true);
    expect(find('clients', 'view')).toBe(false);
    expect(find('clients', 'create')).toBe(false);
  });
});

describe('list', () => {
  it('lists only this agency overrides, filtered by role or person, and drops rows of unknown modules', async () => {
    const { service, db } = setup();
    db.permissionOverride.findMany.mockResolvedValue([
      {
        id: 'p1', role: null, userId: 'u1', module: 'clients', action: 'edit', effect: 'GRANT',
        updatedAt: NOW, user: { name: 'Deepa' }, updatedBy: { name: 'Owner' },
      },
      {
        id: 'p2', role: 'TL', userId: null, module: 'removed-module', action: 'edit', effect: 'GRANT',
        updatedAt: NOW, user: null, updatedBy: { name: 'Owner' },
      },
      {
        id: 'p3', role: 'TL', userId: null, module: 'clients', action: 'nope', effect: 'GRANT',
        updatedAt: NOW, user: null, updatedBy: { name: 'Owner' },
      },
      {
        id: 'p4', role: 'TL', userId: null, module: 'clients', action: 'view', effect: 'DENY',
        updatedAt: NOW, user: null, updatedBy: { name: 'Owner' },
      },
    ]);
    db.permissionOverride.count.mockResolvedValue(4);
    const out = await service.list(caller, { ...PAGE, role: 'TL', userId: 'u1' } as never);
    expect(db.permissionOverride.findMany.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      role: 'TL',
      userId: 'u1',
    });
    expect(db.permissionOverride.findMany.mock.calls[0][0].skip).toBe(10);
    expect(out.items.map((i) => i.id)).toEqual(['p1', 'p4']);
    expect(out.items[0]).toMatchObject({ userName: 'Deepa', updatedByName: 'Owner', updatedAt: NOW.toISOString() });
    expect(out.items[1].userName).toBeNull();
    expect(out.total).toBe(4);
  });

  it('applies no role or person filter when none is asked for', async () => {
    const { service, db } = setup();
    await service.list(caller, PAGE as never);
    expect(db.permissionOverride.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
  });
});

describe('changes', () => {
  it('reads the log through the people of the caller agency', async () => {
    const { service, db } = setup();
    db.permissionChange.findMany.mockResolvedValue([
      {
        id: 'c1', role: 'TL', userId: null, module: 'clients', action: 'edit', fromEffect: null, toEffect: 'GRANT',
        createdAt: NOW, user: null, changedBy: { name: 'Owner' },
      },
      {
        id: 'c2', role: 'TL', userId: 'u1', module: 'gone', action: 'edit', fromEffect: null, toEffect: 'GRANT',
        createdAt: NOW, user: { name: 'Deepa' }, changedBy: { name: 'Owner' },
      },
      {
        id: 'c3', role: null, userId: 'u1', module: 'clients', action: 'bad', fromEffect: null, toEffect: 'GRANT',
        createdAt: NOW, user: { name: 'Deepa' }, changedBy: { name: 'Owner' },
      },
      {
        id: 'c4', role: null, userId: 'u1', module: 'clients', action: 'view', fromEffect: 'GRANT', toEffect: null,
        createdAt: NOW, user: { name: 'Deepa' }, changedBy: { name: 'Owner' },
      },
    ]);
    const out = await service.changes(caller, { ...PAGE, role: 'TL', userId: 'u1' } as never);
    expect(db.permissionChange.findMany.mock.calls[0][0].where).toEqual({
      changedBy: { agencyId: AGENCY },
      role: 'TL',
      userId: 'u1',
    });
    expect(out.items.map((i) => i.id)).toEqual(['c1', 'c4']);
    expect(out.items[1]).toMatchObject({ userName: 'Deepa', fromEffect: 'GRANT', toEffect: null, changedByName: 'Owner' });
  });

  it('has no role or person filter by default', async () => {
    const { service, db } = setup();
    await service.changes(caller, PAGE as never);
    expect(db.permissionChange.findMany.mock.calls[0][0].where).toEqual({ changedBy: { agencyId: AGENCY } });
  });
});

describe('set', () => {
  it.each([
    ['an unknown module', { module: 'nope', action: 'edit', role: 'TL', effect: 'GRANT' }],
    ['an action no route enforces', { module: 'clients', action: 'export', role: 'TL', effect: 'GRANT' }],
  ])('refuses %s', async (_n, body) => {
    const { service, db } = setup();
    await expect(service.set(caller, body as never)).rejects.toThrow('not controlled');
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('needs exactly one subject, a role or a person', async () => {
    const { service } = setup();
    const base = { module: 'clients', action: 'edit', effect: 'GRANT' };
    await expect(service.set(caller, { ...base } as never)).rejects.toThrow('either a role or one person');
    await expect(service.set(caller, { ...base, role: 'TL', userId: 'u1' } as never)).rejects.toThrow('either a role or one person');
  });

  it('answers 404 for a person outside the caller agency (the lookup is bound to it) and 400 for the Owner', async () => {
    const { service, tx } = setup();
    const body = { module: 'clients', action: 'edit', userId: 'u1', effect: 'GRANT' };
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.set(caller, body as never)).rejects.toBeInstanceOf(NotFoundException);
    tx.$queryRaw.mockResolvedValue([{ role: 'BOSS' }]);
    await expect(service.set(caller, body as never)).rejects.toThrow('The Owner always has every permission.');
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
  });

  it('refuses a GRANT the role could never use', async () => {
    const { service, tx } = setup();
    await expect(
      service.set(caller, { module: 'clients', action: 'edit', role: 'TL', effect: 'GRANT' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
  });

  it('refuses a GRANT to a person whose role could never use it, by the role read under the lock', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValue([{ role: 'RECRUITER' }]);
    await expect(
      service.set(caller, { module: 'clients', action: 'edit', userId: 'u1', effect: 'GRANT' } as never),
    ).rejects.toThrow('cannot be given this action');
  });

  it('creates a role override and the change row in one transaction', async () => {
    const { service, tx } = setup();
    const out = await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'GRANT' } as never);
    expect(out).toEqual({ effect: 'GRANT' });
    expect(tx.permissionOverride.create.mock.calls[0][0].data).toEqual({
      agencyId: AGENCY,
      role: 'RECRUITER',
      userId: null,
      module: 'clients',
      action: 'view',
      effect: 'GRANT',
      updatedById: 'owner-1',
    });
    expect(tx.permissionChange.create.mock.calls[0][0].data).toEqual({
      role: 'RECRUITER',
      userId: null,
      module: 'clients',
      action: 'view',
      fromEffect: null,
      toEffect: 'GRANT',
      changedById: 'owner-1',
    });
    expect(tx.permissionOverride.findFirst.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      module: 'clients',
      action: 'view',
      role: 'RECRUITER',
    });
  });

  it('creates a personal override for a person of the agency and takes the lock inside the agency', async () => {
    const { service, tx } = setup();
    await service.set(caller, { module: 'clients', action: 'edit', userId: 'u1', effect: 'GRANT' } as never);
    expect(tx.permissionOverride.findFirst.mock.calls[0][0].where).toMatchObject({ agencyId: AGENCY, userId: 'u1' });
    const data = tx.permissionOverride.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ role: null, userId: 'u1' });
    expect(tx.permissionChange.create.mock.calls[0][0].data.userId).toBe('u1');
  });

  it('changes an existing override and logs the from and to', async () => {
    const { service, tx } = setup();
    tx.permissionOverride.findFirst.mockResolvedValue({ id: 'o1', effect: 'GRANT' });
    const out = await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'DENY' } as never);
    expect(out).toEqual({ effect: 'DENY' });
    expect(tx.permissionOverride.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { effect: 'DENY', updatedById: 'owner-1' },
    });
    expect(tx.permissionChange.create.mock.calls[0][0].data).toMatchObject({ fromEffect: 'GRANT', toEffect: 'DENY' });
  });

  it('removes the override with DEFAULT and logs it', async () => {
    const { service, tx } = setup();
    tx.permissionOverride.findFirst.mockResolvedValue({ id: 'o1', effect: 'DENY' });
    const out = await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'DEFAULT' } as never);
    expect(out).toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionOverride.delete).toHaveBeenCalledWith({ where: { id: 'o1' } });
    expect(tx.permissionChange.create.mock.calls[0][0].data).toMatchObject({ fromEffect: 'DENY', toEffect: null });
  });

  it('writes nothing and logs nothing when the effect is already what was asked for', async () => {
    const { service, tx } = setup();
    await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'DEFAULT' } as never);
    tx.permissionOverride.findFirst.mockResolvedValue({ id: 'o1', effect: 'DENY' });
    await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'DENY' } as never);
    expect(tx.permissionOverride.delete).not.toHaveBeenCalled();
    expect(tx.permissionOverride.update).not.toHaveBeenCalled();
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('treats an unknown effect text as removing the override', async () => {
    const { service } = setup();
    expect(
      await service.set(caller, { module: 'clients', action: 'view', role: 'RECRUITER', effect: 'WHATEVER' } as never),
    ).toEqual({ effect: 'DEFAULT' });
  });
});
