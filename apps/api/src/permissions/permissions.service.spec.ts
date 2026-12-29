import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  PERMISSION_MODULE_KEYS,
  permissionActionsOf,
  resolvePermission,
  type PermissionEffect,
  type Role,
} from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListPermissionsQuery,
  SetPermissionDto,
} from './dto/permissions.dto.js';
import { PermissionsService } from './permissions.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const OVERRIDE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

const subject = (role: Role) => ({
  id: PERSON,
  name: 'Deepa',
  role,
  agencyId: AGENCY,
});
const caller = { id: OWNER, agencyId: AGENCY };

type Row = {
  role: Role | null;
  userId: string | null;
  effect: PermissionEffect;
};

function setup(
  options: {
    overrides?: unknown[];
    current?: { id: string; effect: PermissionEffect } | null;
    person?: { role: Role }[];
  } = {},
) {
  const overrideDelegate = {
    findMany: vi.fn().mockResolvedValue(options.overrides ?? []),
    count: vi.fn().mockResolvedValue(0),
    findFirst: vi.fn().mockResolvedValue(options.current ?? null),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  };
  const changeDelegate = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({}),
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(options.person ?? []),
    $executeRaw: vi.fn().mockResolvedValue(1),
    permissionOverride: overrideDelegate,
    permissionChange: changeDelegate,
  };
  const prisma = {
    permissionOverride: overrideDelegate,
    permissionChange: changeDelegate,
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new PermissionsService(prisma as unknown as PrismaService);
  return { service, prisma, tx, overrideDelegate, changeDelegate };
}

const query = (extra: Partial<ListPermissionsQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ListPermissionsQuery;

describe('PermissionsService.can', () => {
  it('lets the Owner through without reading overrides', async () => {
    const { service, overrideDelegate } = setup();
    await expect(
      service.can(subject('BOSS'), 'clients', 'delete'),
    ).resolves.toBe(true);
    expect(overrideDelegate.findMany).not.toHaveBeenCalled();
  });

  it('reads overrides inside the agency for the role or the person', async () => {
    const { service, overrideDelegate } = setup();
    await service.can(subject('RECRUITER'), 'clients', 'view');
    expect(overrideDelegate.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        module: 'clients',
        action: 'view',
        OR: [{ role: 'RECRUITER' }, { userId: PERSON }],
      },
      select: { role: true, userId: true, effect: true },
    });
  });

  it('lets a personal DENY beat a role GRANT', async () => {
    const rows: Row[] = [
      { role: 'TL', userId: null, effect: 'GRANT' },
      { role: null, userId: PERSON, effect: 'DENY' },
    ];
    const { service } = setup({ overrides: rows });
    await expect(service.can(subject('TL'), 'clients', 'view')).resolves.toBe(
      false,
    );
  });

  it('lets a personal GRANT beat a role DENY', async () => {
    const rows: Row[] = [
      { role: 'RECRUITER', userId: null, effect: 'DENY' },
      { role: null, userId: PERSON, effect: 'GRANT' },
    ];
    const { service } = setup({ overrides: rows });
    await expect(
      service.can(subject('RECRUITER'), 'clients', 'view'),
    ).resolves.toBe(true);
  });

  it('applies a role GRANT when there is no personal row', async () => {
    const { service } = setup({
      overrides: [{ role: 'RECRUITER', userId: null, effect: 'GRANT' }],
    });
    await expect(
      service.can(subject('RECRUITER'), 'clients', 'view'),
    ).resolves.toBe(true);
  });

  it('falls back to the role default when there are no override rows', async () => {
    const { service } = setup();
    // clients.view: TL yes, Recruiter no (shared defaults).
    await expect(service.can(subject('TL'), 'clients', 'view')).resolves.toBe(
      resolvePermission({ role: 'TL', module: 'clients', action: 'view' }),
    );
    await expect(service.can(subject('TL'), 'clients', 'view')).resolves.toBe(
      true,
    );
    await expect(
      service.can(subject('RECRUITER'), 'clients', 'view'),
    ).resolves.toBe(false);
  });
});

describe('PermissionsService.mine', () => {
  const total = PERMISSION_MODULE_KEYS.reduce(
    (sum, m) => sum + permissionActionsOf(m).length,
    0,
  );

  it('answers every enforced action as allowed for the Owner but the three asks upward (D-22135), with no query', async () => {
    const { service, overrideDelegate } = setup();
    const { items } = await service.mine(subject('BOSS'));
    expect(overrideDelegate.findMany).not.toHaveBeenCalled();
    expect(items).toHaveLength(total);
    expect(
      items.filter((i) => !i.allowed).map((i) => `${i.module}.${i.action}`),
    ).toEqual([
      'client_billing_rules.create',
      'stage_requests.create',
      'feedback.create',
    ]);
  });

  it('reads overrides of the caller agency for the role or person, with no module filter', async () => {
    const { service, overrideDelegate } = setup();
    await service.mine(subject('TL'));
    expect(overrideDelegate.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        OR: [{ role: 'TL' }, { userId: PERSON }],
      },
      select: {
        role: true,
        userId: true,
        module: true,
        action: true,
        effect: true,
      },
    });
  });

  it('changes only the (module, action) an override names', async () => {
    const { service } = setup({
      overrides: [
        {
          role: 'TL',
          userId: null,
          module: 'clients',
          action: 'view',
          effect: 'DENY',
        },
      ],
    });
    const { items } = await service.mine(subject('TL'));
    expect(items).toHaveLength(total);
    for (const item of items) {
      const expected =
        item.module === 'clients' && item.action === 'view'
          ? false
          : resolvePermission({
              role: 'TL',
              module: item.module,
              action: item.action,
            });
      expect(item.allowed).toBe(expected);
    }
  });

  it('lets a personal override beat a role override for the one action', async () => {
    const { service } = setup({
      overrides: [
        {
          role: 'RECRUITER',
          userId: null,
          module: 'clients',
          action: 'view',
          effect: 'DENY',
        },
        {
          role: null,
          userId: PERSON,
          module: 'clients',
          action: 'view',
          effect: 'GRANT',
        },
      ],
    });
    const { items } = await service.mine(subject('RECRUITER'));
    expect(
      items.find((i) => i.module === 'clients' && i.action === 'view')?.allowed,
    ).toBe(true);
  });
});

describe('PermissionsService.list', () => {
  const row = (extra: Record<string, unknown> = {}) => ({
    id: OVERRIDE,
    role: 'MANAGER',
    userId: null,
    module: 'clients',
    action: 'view',
    effect: 'DENY',
    updatedAt: new Date('2026-12-01T05:30:00.000Z'),
    user: null,
    updatedBy: { name: 'Deepa' },
    ...extra,
  });

  it('filters by agency, role and person and pages both calls in one transaction', async () => {
    const { service, prisma, overrideDelegate } = setup();
    overrideDelegate.findMany.mockResolvedValue([row()]);
    overrideDelegate.count.mockResolvedValue(41);
    const result = await service.list(
      caller,
      query({ role: 'MANAGER', userId: PERSON, page: 2, pageSize: 20 }),
    );
    const where = { agencyId: AGENCY, role: 'MANAGER', userId: PERSON };
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(overrideDelegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(overrideDelegate.count).toHaveBeenCalledWith({ where });
    expect(result).toMatchObject({ total: 41, page: 2, pageSize: 20 });
  });

  it('with no filters binds only the agency', async () => {
    const { service, overrideDelegate } = setup();
    await service.list(caller, query());
    expect(overrideDelegate.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
    });
  });

  it('maps a role override (no person) to a null userName and an ISO date', async () => {
    const { service, overrideDelegate } = setup();
    overrideDelegate.findMany.mockResolvedValue([row()]);
    overrideDelegate.count.mockResolvedValue(1);
    const { items } = await service.list(caller, query());
    expect(items).toEqual([
      {
        id: OVERRIDE,
        role: 'MANAGER',
        userId: null,
        userName: null,
        module: 'clients',
        action: 'view',
        effect: 'DENY',
        updatedAt: '2026-12-01T05:30:00.000Z',
        updatedByName: 'Deepa',
      },
    ]);
  });

  it('names the person of a personal override', async () => {
    const { service, overrideDelegate } = setup();
    overrideDelegate.findMany.mockResolvedValue([
      row({ role: null, userId: PERSON, user: { name: 'Deepa' } }),
    ]);
    const { items } = await service.list(caller, query());
    expect(items[0]).toMatchObject({ userId: PERSON, userName: 'Deepa' });
  });

  it('keeps the real total and the echoed page when every row of the page is dropped', async () => {
    const { service, overrideDelegate } = setup();
    overrideDelegate.findMany.mockResolvedValue([
      row({ id: 'x', module: 'retired-module' }),
      row({ id: 'y', module: 'another-retired-module' }),
    ]);
    overrideDelegate.count.mockResolvedValue(2);
    await expect(service.list(caller, query({ page: 1 }))).resolves.toEqual({
      items: [],
      total: 2,
      page: 1,
      pageSize: 20,
    });
  });

  it('drops a row of an unknown module or action but keeps the real total', async () => {
    const { service, overrideDelegate } = setup();
    overrideDelegate.findMany.mockResolvedValue([
      row(),
      row({ id: 'x', module: 'retired-module' }),
      row({ id: 'y', action: 'retired-action' }),
    ]);
    overrideDelegate.count.mockResolvedValue(3);
    const { items, total } = await service.list(caller, query());
    expect(items).toHaveLength(1);
    expect(total).toBe(3);
  });

  it('returns no items for a page past the end and echoes the page', async () => {
    const { service, overrideDelegate } = setup();
    overrideDelegate.count.mockResolvedValue(7);
    const result = await service.list(caller, query({ page: 9 }));
    expect(result).toEqual({ items: [], total: 7, page: 9, pageSize: 20 });
  });
});

describe('PermissionsService.changes', () => {
  const change = (extra: Record<string, unknown> = {}) => ({
    id: OVERRIDE,
    role: 'TL',
    userId: null,
    module: 'clients',
    action: 'edit',
    fromEffect: null,
    toEffect: 'GRANT',
    createdAt: new Date('2026-12-02T10:00:00.000Z'),
    user: null,
    changedBy: { name: 'Deepa' },
    ...extra,
  });

  it('is limited to changes made by people of the caller agency', async () => {
    const { service, changeDelegate } = setup();
    await service.changes(caller, query());
    expect(changeDelegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { changedBy: { agencyId: AGENCY } },
        skip: 0,
        take: 20,
      }),
    );
    expect(changeDelegate.count).toHaveBeenCalledWith({
      where: { changedBy: { agencyId: AGENCY } },
    });
  });

  it('adds the role and person filters to the agency bound', async () => {
    const { service, changeDelegate } = setup();
    await service.changes(caller, query({ role: 'TL', userId: PERSON }));
    expect(changeDelegate.count).toHaveBeenCalledWith({
      where: {
        changedBy: { agencyId: AGENCY },
        role: 'TL',
        userId: PERSON,
      },
    });
  });

  it('maps names, effects and the date', async () => {
    const { service, changeDelegate } = setup();
    changeDelegate.findMany.mockResolvedValue([
      change(),
      change({ id: 'b', module: 'retired-module' }),
    ]);
    changeDelegate.count.mockResolvedValue(2);
    const result = await service.changes(caller, query());
    expect(result.items).toEqual([
      {
        id: OVERRIDE,
        role: 'TL',
        userId: null,
        userName: null,
        module: 'clients',
        action: 'edit',
        fromEffect: null,
        toEffect: 'GRANT',
        changedByName: 'Deepa',
        createdAt: '2026-12-02T10:00:00.000Z',
      },
    ]);
    expect(result.total).toBe(2);
  });

  it('names the person a personal change was about', async () => {
    const { service, changeDelegate } = setup();
    changeDelegate.findMany.mockResolvedValue([
      change({ role: null, userId: PERSON, user: { name: 'Deepa' } }),
    ]);
    const { items } = await service.changes(caller, query());
    expect(items[0]).toMatchObject({ userId: PERSON, userName: 'Deepa' });
  });
});

describe('PermissionsService.set', () => {
  const body = (extra: Partial<SetPermissionDto> = {}): SetPermissionDto => ({
    module: 'clients',
    action: 'view',
    effect: 'GRANT',
    role: 'RECRUITER',
    ...extra,
  });

  it.each([
    ['an unknown module', { module: 'nope' as never }],
    ['an action the module does not control', { action: 'export' as never }],
  ])('rejects %s before opening a transaction', async (_name, extra) => {
    const { service, prisma } = setup();
    await expect(service.set(caller, body(extra))).rejects.toThrow(
      new BadRequestException('This action is not controlled for this module.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['both a role and a person', { role: 'TL' as Role, userId: PERSON }],
    ['neither', { role: undefined, userId: undefined }],
    ['a null role and no person', { role: null as never, userId: undefined }],
    ['no role and a null person', { role: undefined, userId: null as never }],
  ])('rejects %s', async (_name, extra) => {
    const { service, prisma } = setup();
    await expect(service.set(caller, body(extra))).rejects.toThrow(
      new BadRequestException('Choose either a role or one person.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(['GRANT', 'DENY'] as const)(
    'refuses a %s override aimed at the Owner role, before any transaction',
    async (effect) => {
      const { service, prisma } = setup();
      await expect(
        service.set(caller, body({ role: 'BOSS', effect })),
      ).rejects.toThrow(
        new BadRequestException('The Owner always has every permission.'),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('still lets DEFAULT clear a stray row left for the Owner role', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'DENY' },
    });
    await expect(
      service.set(caller, body({ role: 'BOSS', effect: 'DEFAULT' })),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionOverride.delete).toHaveBeenCalledWith({
      where: { id: OVERRIDE },
    });
  });

  it('rejects an effect that is neither GRANT, DENY nor DEFAULT and changes nothing', async () => {
    const { service, prisma, tx } = setup({
      current: { id: OVERRIDE, effect: 'DENY' },
    });
    await expect(
      service.set(caller, body({ effect: 'GRNAT' as never })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.permissionOverride.delete).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a person outside the agency, binding the agency in the lock query', async () => {
    const { service, tx } = setup({ person: [] });
    await expect(
      service.set(caller, body({ role: undefined, userId: PERSON })),
    ).rejects.toThrow(new NotFoundException('This person was not found.'));
    const values = tx.$queryRaw.mock.calls[0].slice(1);
    expect(values).toEqual([PERSON, AGENCY]);
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an archived person: the lock query filters archivedAt and nothing is written', async () => {
    const { service, tx } = setup({ person: [] });
    await expect(
      service.set(caller, body({ role: undefined, userId: PERSON })),
    ).rejects.toBeInstanceOf(NotFoundException);
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toContain('"archivedAt" IS NULL');
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('refuses to override the Owner', async () => {
    const { service, tx } = setup({ person: [{ role: 'BOSS' }] });
    await expect(
      service.set(caller, body({ role: undefined, userId: PERSON })),
    ).rejects.toThrow(
      new BadRequestException('The Owner always has every permission.'),
    );
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('refuses a GRANT a role could never use, writing nothing', async () => {
    const { service, tx } = setup();
    await expect(
      service.set(
        caller,
        body({ module: 'clients', action: 'create', role: 'RECRUITER' }),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'This role cannot be given this action: it cannot run what the action changes.',
      ),
    );
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('allows a DENY of an action the role cannot run (nothing to grant)', async () => {
    const { service, tx } = setup();
    await expect(
      service.set(
        caller,
        body({
          module: 'clients',
          action: 'create',
          role: 'RECRUITER',
          effect: 'DENY',
        }),
      ),
    ).resolves.toEqual({ effect: 'DENY' });
    expect(tx.permissionOverride.create).toHaveBeenCalledTimes(1);
  });

  it('checks the grant against the locked role of the person, not any role sent', async () => {
    const { service, tx } = setup({ person: [{ role: 'RECRUITER' }] });
    await expect(
      service.set(
        caller,
        body({
          role: undefined,
          userId: PERSON,
          module: 'clients',
          action: 'create',
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
  });

  it('creates a new role override, logs it and takes the advisory lock first', async () => {
    const { service, tx } = setup();
    await expect(
      service.set(caller, body({ role: 'MANAGER', effect: 'DENY' })),
    ).resolves.toEqual({ effect: 'DENY' });
    expect(tx.permissionOverride.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        module: 'clients',
        action: 'view',
        role: 'MANAGER',
      },
      select: { id: true, effect: true },
    });
    expect(tx.permissionOverride.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        role: 'MANAGER',
        userId: null,
        module: 'clients',
        action: 'view',
        effect: 'DENY',
        updatedById: OWNER,
      },
    });
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: {
        role: 'MANAGER',
        userId: null,
        module: 'clients',
        action: 'view',
        fromEffect: null,
        toEffect: 'DENY',
        changedById: OWNER,
      },
    });
    const lock = tx.$executeRaw.mock.calls[0];
    expect(lock[1]).toBe(`permission:${AGENCY}:MANAGER:clients:view`);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.permissionOverride.findFirst.mock.invocationCallOrder[0],
    );
  });

  it('creates a personal override with the role left empty', async () => {
    const { service, tx } = setup({ person: [{ role: 'TL' }] });
    await service.set(
      caller,
      body({ role: undefined, userId: PERSON, effect: 'GRANT' }),
    );
    expect(tx.permissionOverride.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        module: 'clients',
        action: 'view',
        userId: PERSON,
      },
      select: { id: true, effect: true },
    });
    expect(tx.permissionOverride.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        agencyId: AGENCY,
        role: null,
        userId: PERSON,
        effect: 'GRANT',
        updatedById: OWNER,
      }),
    });
    expect(tx.$executeRaw.mock.calls[0][1]).toBe(
      `permission:${AGENCY}:${PERSON}:clients:view`,
    );
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        role: null,
        userId: PERSON,
        fromEffect: null,
        toEffect: 'GRANT',
      }),
    });
  });

  it('updates an existing override and stamps who changed it', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'GRANT' },
    });
    await expect(
      service.set(caller, body({ effect: 'DENY' })),
    ).resolves.toEqual({ effect: 'DENY' });
    expect(tx.permissionOverride.update).toHaveBeenCalledWith({
      where: { id: OVERRIDE },
      data: { effect: 'DENY', updatedById: OWNER },
    });
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromEffect: 'GRANT', toEffect: 'DENY' }),
    });
  });

  it('does nothing when the effect is already the current one', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'GRANT' },
    });
    await expect(
      service.set(caller, body({ effect: 'GRANT' })),
    ).resolves.toEqual({ effect: 'GRANT' });
    expect(tx.permissionOverride.update).not.toHaveBeenCalled();
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('DEFAULT removes the override and logs it', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'DENY' },
    });
    await expect(
      service.set(caller, body({ effect: 'DEFAULT' })),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionOverride.delete).toHaveBeenCalledWith({
      where: { id: OVERRIDE },
    });
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromEffect: 'DENY',
        toEffect: null,
        changedById: OWNER,
      }),
    });
  });

  it('DEFAULT on a role override deletes that role row, writes no other row and logs role, no person and the caller', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'GRANT' },
    });
    await expect(
      service.set(caller, body({ role: 'TL', effect: 'DEFAULT' })),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.permissionOverride.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        module: 'clients',
        action: 'view',
        role: 'TL',
      },
      select: { id: true, effect: true },
    });
    expect(tx.permissionOverride.delete).toHaveBeenCalledWith({
      where: { id: OVERRIDE },
    });
    expect(tx.permissionOverride.update).not.toHaveBeenCalled();
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: {
        role: 'TL',
        userId: null,
        module: 'clients',
        action: 'view',
        fromEffect: 'GRANT',
        toEffect: null,
        changedById: OWNER,
      },
    });
  });

  it('DEFAULT on a personal override reads the locked person, deletes the row and logs the person with no role', async () => {
    const { service, tx } = setup({
      current: { id: OVERRIDE, effect: 'DENY' },
      person: [{ role: 'RECRUITER' }],
    });
    await expect(
      service.set(
        caller,
        body({ role: undefined, userId: PERSON, effect: 'DEFAULT' }),
      ),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionOverride.findFirst).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        module: 'clients',
        action: 'view',
        userId: PERSON,
      },
      select: { id: true, effect: true },
    });
    expect(tx.permissionOverride.delete).toHaveBeenCalledWith({
      where: { id: OVERRIDE },
    });
    expect(tx.permissionChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        role: null,
        userId: PERSON,
        fromEffect: 'DENY',
        toEffect: null,
      }),
    });
  });

  it('DEFAULT with no override is a no-op', async () => {
    const { service, tx } = setup({ current: null });
    await expect(
      service.set(caller, body({ effect: 'DEFAULT' })),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionOverride.delete).not.toHaveBeenCalled();
    expect(tx.permissionOverride.create).not.toHaveBeenCalled();
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });

  it('DEFAULT is allowed even for an action the role could not be granted', async () => {
    const { service, tx } = setup({ current: null });
    await expect(
      service.set(
        caller,
        body({ action: 'create', role: 'RECRUITER', effect: 'DEFAULT' }),
      ),
    ).resolves.toEqual({ effect: 'DEFAULT' });
    expect(tx.permissionChange.create).not.toHaveBeenCalled();
  });
});
