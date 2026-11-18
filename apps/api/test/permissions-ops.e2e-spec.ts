import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

/**
 * T-2071 part A (NEW-048, D-2330): interviews, joinings (with the joining kit and billing days), leads, expenses and
 * tasks under the permission builder. The matrix lists every route with the roles its old `@Roles` let through,
 * written here by hand (not read from `PERMISSION_MODULES`), so it proves each role's result is what it was before the
 * move: a listed role is never refused by the guard (its answer is 200, 400 or 404), any other role gets 403. The file
 * owns its agency, so its role-level overrides reach no other spec file.
 */
describe('Permission builder: interviews, joinings, leads, expenses, tasks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;

  const anyId = '00000000-0000-4000-8000-000000000001';
  const OPS: readonly Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'];
  const JOINING_READ: readonly Role[] = ['BOSS', 'MANAGER', 'TL', 'ACCOUNTS'];
  const LEADERSHIP_TL: readonly Role[] = ['BOSS', 'MANAGER', 'TL'];
  const EXPENSE: readonly Role[] = ['BOSS', 'MANAGER', 'ACCOUNTS'];
  const DECIDE: readonly Role[] = ['BOSS', 'MANAGER'];
  const BILLING: readonly Role[] = ['BOSS', 'ACCOUNTS'];

  type Method = 'get' | 'post' | 'patch' | 'put';
  const ROUTES: [Method, string, readonly Role[]][] = [
    ['get', '/interviews', OPS],
    ['get', '/interviews/lineup', OPS],
    ['get', '/interviews/lineup/breakdown', OPS],
    ['get', `/interviews/${anyId}`, OPS],
    ['get', `/interviews/${anyId}/changes`, OPS],
    ['post', '/interviews', OPS],
    ['patch', `/interviews/${anyId}`, OPS],
    ['get', '/joinings', JOINING_READ],
    ['get', `/joinings/${anyId}`, JOINING_READ],
    ['get', `/joinings/${anyId}/changes`, JOINING_READ],
    ['post', '/joinings', LEADERSHIP_TL],
    ['patch', `/joinings/${anyId}`, LEADERSHIP_TL],
    ['patch', `/joinings/${anyId}/billing-days`, BILLING],
    ['get', `/joinings/${anyId}/documents`, JOINING_READ],
    ['patch', `/joinings/${anyId}/documents/ID_PROOF`, LEADERSHIP_TL],
    ['get', '/leads', LEADERSHIP_TL],
    ['get', '/leads/channels', LEADERSHIP_TL],
    ['post', '/leads/import', LEADERSHIP_TL],
    ['get', `/leads/${anyId}`, LEADERSHIP_TL],
    ['post', '/leads', LEADERSHIP_TL],
    ['patch', `/leads/${anyId}`, LEADERSHIP_TL],
    ['post', `/leads/${anyId}/archive`, LEADERSHIP_TL],
    ['post', `/leads/${anyId}/convert`, LEADERSHIP_TL],
    ['post', `/leads/${anyId}/assign`, LEADERSHIP_TL],
    ['get', '/expenses', EXPENSE],
    ['get', `/expenses/${anyId}`, EXPENSE],
    ['post', '/expenses', EXPENSE],
    ['post', `/expenses/${anyId}/approve`, DECIDE],
    ['post', `/expenses/${anyId}/reject`, DECIDE],
    ['get', '/tasks', OPS],
    ['get', '/tasks/assignees', OPS],
    ['post', '/tasks', OPS],
    ['patch', `/tasks/${anyId}`, OPS],
    ['post', `/tasks/${anyId}/archive`, OPS],
  ];

  const send = (
    method: Method,
    path: string,
    cookie: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body ?? {});
  };
  const setPermission = (cookie: string, body: object) =>
    send('put', '/permissions', cookie, body);

  const people = new Map<Role, { id: string; cookie: string }>();
  let ownerCookie: string;

  async function person(role: Role) {
    const user = await createDeepa(role);
    return { id: user.id, cookie: await sessionFor(user) };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    for (const role of ROLES) people.set(role, await person(role));
    ownerCookie = people.get('BOSS')!.cookie;
  });

  afterAll(async () => {
    await prisma.permissionChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.permissionOverride.deleteMany({ where: { agencyId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('every route keeps each role exactly as its old @Roles: listed roles pass the guard, the rest get 403', async () => {
    const wrong: string[] = [];
    for (const [method, path, allowed] of ROUTES) {
      for (const role of ROLES) {
        const res = await send(method, path, people.get(role)!.cookie);
        const refused = res.status === 403;
        if (refused === allowed.includes(role)) {
          wrong.push(
            `${role} ${method.toUpperCase()} ${path} -> ${res.status}`,
          );
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('a role-level block removes a route for the whole role, a personal grant gives it back to one person', async () => {
    const blocked = people.get('MANAGER')!;
    const regranted = await person('MANAGER');
    const approve = `/expenses/${anyId}/approve`;
    await send('post', approve, blocked.cookie).expect(404);
    await setPermission(ownerCookie, {
      role: 'MANAGER',
      module: 'expenses',
      action: 'approve',
      effect: 'DENY',
    }).expect(200);
    await send('post', approve, blocked.cookie).expect(403);
    await send('post', approve, regranted.cookie).expect(403);
    // The rest of the module and the Owner are untouched.
    await send('get', '/expenses', blocked.cookie).expect(200);
    await send('post', approve, ownerCookie).expect(404);

    await setPermission(ownerCookie, {
      userId: regranted.id,
      module: 'expenses',
      action: 'approve',
      effect: 'GRANT',
    }).expect(200);
    await send('post', approve, regranted.cookie).expect(404);
    await send('post', approve, blocked.cookie).expect(403);

    await setPermission(ownerCookie, {
      role: 'MANAGER',
      module: 'expenses',
      action: 'approve',
      effect: 'DEFAULT',
    }).expect(200);
    await send('post', approve, blocked.cookie).expect(404);
  });

  it('a personal block closes one action of each module for that person only', async () => {
    const tl = people.get('TL')!;
    const other = await person('TL');
    const accounts = people.get('ACCOUNTS')!;
    const recruiter = people.get('RECRUITER')!;
    const cases: [string, string, Method, string, string][] = [
      [tl.id, 'interviews', 'get', '/interviews', tl.cookie],
      [tl.id, 'joinings', 'get', '/joinings', tl.cookie],
      [tl.id, 'leads', 'get', '/leads', tl.cookie],
      [recruiter.id, 'tasks', 'get', '/tasks', recruiter.cookie],
      [accounts.id, 'expenses', 'get', '/expenses', accounts.cookie],
    ];
    for (const [userId, module, method, path, cookie] of cases) {
      await send(method, path, cookie).expect(200);
      await setPermission(ownerCookie, {
        userId,
        module,
        action: 'view',
        effect: 'DENY',
      }).expect(200);
      await send(method, path, cookie).expect(403);
    }
    await send('get', '/leads', other.cookie).expect(200);
    // A block on the joining's view closes its kit too; editing the kit is its own action.
    await send('get', `/joinings/${anyId}/documents`, tl.cookie).expect(403);
    // Billing days are their own module: a block on joinings view leaves Accounts' billing days alone.
    await setPermission(ownerCookie, {
      userId: accounts.id,
      module: 'joinings',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send(
      'patch',
      `/joinings/${anyId}/billing-days`,
      accounts.cookie,
    ).expect(400);
    await setPermission(ownerCookie, {
      userId: accounts.id,
      module: 'joining_billing',
      action: 'edit',
      effect: 'DENY',
    }).expect(200);
    await send(
      'patch',
      `/joinings/${anyId}/billing-days`,
      accounts.cookie,
    ).expect(403);
  });

  it('converting or assigning a lead also needs candidates create, so a block there closes both', async () => {
    const manager = await person('MANAGER');
    await send('post', `/leads/${anyId}/convert`, manager.cookie).expect(404);
    await send('post', `/leads/${anyId}/assign`, manager.cookie).expect(400);
    await setPermission(ownerCookie, {
      userId: manager.id,
      module: 'candidates',
      action: 'create',
      effect: 'DENY',
    }).expect(200);
    await send('post', `/leads/${anyId}/convert`, manager.cookie).expect(403);
    await send('post', `/leads/${anyId}/assign`, manager.cookie).expect(403);
    await send('get', '/leads', manager.cookie).expect(200);
  });

  it('a grant can never reach a role the route did not let in before', async () => {
    const refused: [Role, string, string][] = [
      ['ACCOUNTS', 'interviews', 'view'],
      ['RECRUITER', 'joinings', 'view'],
      ['ACCOUNTS', 'joinings', 'edit'],
      ['MANAGER', 'joining_billing', 'edit'],
      ['RECRUITER', 'leads', 'view'],
      ['ACCOUNTS', 'leads', 'create'],
      ['TL', 'expenses', 'view'],
      ['ACCOUNTS', 'expenses', 'approve'],
      ['ACCOUNTS', 'tasks', 'view'],
    ];
    for (const [role, module, action] of refused) {
      await setPermission(ownerCookie, {
        role,
        module,
        action,
        effect: 'GRANT',
      }).expect(400);
      await setPermission(ownerCookie, {
        userId: people.get(role)!.id,
        module,
        action,
        effect: 'GRANT',
      }).expect(400);
    }
  });

  it('the builder lists the new modules with only the actions a route enforces', async () => {
    const res = await send(
      'get',
      '/permissions/me',
      people.get('RECRUITER')!.cookie,
    ).expect(200);
    const pairs = (res.body.items as { module: string; action: string }[])
      .filter((i) =>
        [
          'interviews',
          'joinings',
          'joining_billing',
          'leads',
          'expenses',
          'tasks',
        ].includes(i.module),
      )
      .map((i) => `${i.module}.${i.action}`);
    expect(pairs).toEqual([
      'interviews.view',
      'interviews.create',
      'interviews.edit',
      'joinings.view',
      'joinings.create',
      'joinings.edit',
      'joining_billing.edit',
      'leads.view',
      'leads.create',
      'leads.edit',
      'leads.delete',
      'leads.assign',
      'expenses.view',
      'expenses.create',
      'expenses.approve',
      'tasks.view',
      'tasks.create',
      'tasks.edit',
      'tasks.delete',
    ]);
  });
});
