import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/**
 * T-864 (F-131, D-600): the Owner's permission builder. Overrides are written for one person almost everywhere:
 * a role-level override is visible to every spec file running in parallel, so the only role-level case here sets
 * and removes an override nobody else exercises (Team Lead on the accounting export) with no request in between.
 */
describe('Permission builder (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const send = (
    method: 'get' | 'put' | 'post',
    path: string,
    cookie: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body);
  };
  const setPermission = (cookie: string, body: object) =>
    send('put', '/permissions', cookie, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.permissionChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.permissionOverride.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function person(role: Role) {
    const user = await createDeepa(role);
    return { user, cookie: await sessionFor(user) };
  }

  it('only the Owner reads or writes overrides, and everyone reads their own', async () => {
    const owner = await person('BOSS');
    for (const role of ROLES.filter((r) => r !== 'BOSS')) {
      const { user, cookie } = await person(role);
      await send('get', '/permissions', cookie).expect(403);
      await send('get', '/permissions/changes', cookie).expect(403);
      await setPermission(cookie, {
        userId: user.id,
        module: 'clients',
        action: 'create',
        effect: 'GRANT',
      }).expect(403);
      await send('get', '/permissions/me', cookie).expect(200);
    }
    await send('get', '/permissions', owner.cookie).expect(200);
  });

  it('a personal grant opens a route the role cannot, and removing it closes the route again', async () => {
    const owner = await person('BOSS');
    const tl = await person('TL');
    // An empty body is a 400 once the guards let the request through, a 403 before.
    await send('post', '/clients', tl.cookie, {}).expect(403);
    await setPermission(owner.cookie, {
      userId: tl.user.id,
      module: 'clients',
      action: 'create',
      effect: 'GRANT',
    }).expect(200);
    await send('post', '/clients', tl.cookie, {}).expect(400);
    const mine = await send('get', '/permissions/me', tl.cookie).expect(200);
    expect(mine.body.items).toContainEqual({
      module: 'clients',
      action: 'create',
      allowed: true,
    });
    await setPermission(owner.cookie, {
      userId: tl.user.id,
      module: 'clients',
      action: 'create',
      effect: 'DEFAULT',
    }).expect(200);
    await send('post', '/clients', tl.cookie, {}).expect(403);
  });

  it('a personal block closes a route the role has, and only for that person', async () => {
    const owner = await person('BOSS');
    const blocked = await person('MANAGER');
    const other = await person('MANAGER');
    await send('get', '/clients', blocked.cookie).expect(200);
    await setPermission(owner.cookie, {
      userId: blocked.user.id,
      module: 'clients',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    const res = await send('get', '/clients', blocked.cookie).expect(403);
    expect(res.body.message).toBe('You do not have permission to do this.');
    await send('get', '/clients', other.cookie).expect(200);
    // Other actions of the module are untouched.
    await send('post', '/clients', blocked.cookie, {}).expect(400);
  });

  it('the accounting export follows the permission: Accounts by default, a Manager once granted', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const accounts = await person('ACCOUNTS');
    const path = '/invoices/accounting-export';
    // No query: 400 means the permission passed.
    await send('get', path, manager.cookie).expect(403);
    await send('get', path, accounts.cookie).expect(400);
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'accounting',
      action: 'export',
      effect: 'GRANT',
    }).expect(200);
    await send('get', path, manager.cookie).expect(400);
    await setPermission(owner.cookie, {
      userId: accounts.user.id,
      module: 'accounting',
      action: 'export',
      effect: 'DENY',
    }).expect(200);
    await send('get', path, accounts.cookie).expect(403);
  });

  it('a person override beats the role override; the role override applies to the whole role', async () => {
    const owner = await person('BOSS');
    const tl = await person('TL');
    const other = await person('TL');
    const path = '/invoices/accounting-export';
    // Set and remove straight away: role-level rows are seen by every spec file.
    await setPermission(owner.cookie, {
      role: 'TL',
      module: 'accounting',
      action: 'export',
      effect: 'GRANT',
    }).expect(200);
    await setPermission(owner.cookie, {
      userId: tl.user.id,
      module: 'accounting',
      action: 'export',
      effect: 'DENY',
    }).expect(200);
    const results = [
      (await send('get', path, tl.cookie)).status,
      (await send('get', path, other.cookie)).status,
    ];
    await setPermission(owner.cookie, {
      role: 'TL',
      module: 'accounting',
      action: 'export',
      effect: 'DEFAULT',
    }).expect(200);
    expect(results).toEqual([403, 400]);
    await send('get', path, other.cookie).expect(403);
  });

  it('writes history with who, when and the previous value, once per real change', async () => {
    const owner = await person('BOSS');
    const target = await person('RECRUITER');
    const body = { userId: target.user.id, module: 'clients', action: 'view' };
    await setPermission(owner.cookie, { ...body, effect: 'GRANT' }).expect(200);
    await setPermission(owner.cookie, { ...body, effect: 'GRANT' }).expect(200);
    await setPermission(owner.cookie, { ...body, effect: 'DENY' }).expect(200);
    await setPermission(owner.cookie, { ...body, effect: 'DEFAULT' }).expect(
      200,
    );
    await setPermission(owner.cookie, { ...body, effect: 'DEFAULT' }).expect(
      200,
    );
    const res = await send(
      'get',
      `/permissions/changes?userId=${target.user.id}`,
      owner.cookie,
    ).expect(200);
    const steps = (
      res.body.items as { fromEffect: string | null; toEffect: string | null }[]
    )
      .map((c) => [c.fromEffect, c.toEffect])
      .reverse();
    expect(steps).toEqual([
      [null, 'GRANT'],
      ['GRANT', 'DENY'],
      ['DENY', null],
    ]);
    expect(res.body.items[0]).toMatchObject({
      changedByName: 'Deepa',
      userName: 'Deepa',
      module: 'clients',
      action: 'view',
    });
    const list = await send(
      'get',
      `/permissions?userId=${target.user.id}`,
      owner.cookie,
    ).expect(200);
    expect(list.body.total).toBe(0);
  });

  it('refuses the Owner, a missing or double subject, and an action no route enforces', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const base = { module: 'clients', action: 'edit', effect: 'DENY' };
    await setPermission(owner.cookie, { ...base, role: 'BOSS' }).expect(400);
    await setPermission(owner.cookie, {
      ...base,
      userId: owner.user.id,
    }).expect(400);
    await setPermission(owner.cookie, base).expect(400);
    await setPermission(owner.cookie, {
      ...base,
      role: 'MANAGER',
      userId: manager.user.id,
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'clients',
      action: 'export',
      effect: 'GRANT',
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'nothing',
      action: 'edit',
      effect: 'GRANT',
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: '00000000-0000-4000-8000-000000000000',
      module: 'clients',
      action: 'edit',
      effect: 'DENY',
    }).expect(404);
    expect(
      await prisma.permissionOverride.count({
        where: { OR: [{ userId: manager.user.id }, { userId: owner.user.id }] },
      }),
    ).toBe(0);
  });

  it('the Owner is never limited, even by a row written straight to the database', async () => {
    const owner = await person('BOSS');
    await expect(
      prisma.permissionOverride.create({
        data: {
          role: 'BOSS',
          module: 'clients',
          action: 'view',
          effect: 'DENY',
          updatedById: owner.user.id,
        },
      }),
    ).rejects.toThrow();
    await prisma.permissionOverride.create({
      data: {
        userId: owner.user.id,
        module: 'clients',
        action: 'view',
        effect: 'DENY',
        updatedById: owner.user.id,
      },
    });
    await send('get', '/clients', owner.cookie).expect(200);
  });
});
