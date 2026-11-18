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
 * T-2125 (T-2071 part B, NEW-048, D-2340): employees (with salary, history, documents, identity), assets,
 * deployments (with settlement), attendance, leaves and shortfalls under the permission builder. The matrix lists every
 * route that had a `@Roles` with the roles it let through, written here by hand (not read from `PERMISSION_MODULES`),
 * plus the self-service routes that had none and stay open to every role. A listed role is never refused by the guard
 * (its answer is 200, 400 or 404), any other role gets 403. The file owns its agency, so its role-level overrides reach
 * no other spec file.
 */
describe('Permission builder: employees, assets, deployments, attendance, leaves (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;

  const anyId = '00000000-0000-4000-8000-000000000001';
  const ALL: readonly Role[] = ROLES;
  const MANAGEMENT: readonly Role[] = ['BOSS', 'MANAGER'];
  const OWNER_ACCOUNTS: readonly Role[] = ['BOSS', 'ACCOUNTS'];
  const DEPLOY_READ: readonly Role[] = ['BOSS', 'MANAGER', 'ACCOUNTS'];
  const LEADS: readonly Role[] = ['BOSS', 'MANAGER', 'TL'];

  type Method = 'get' | 'post' | 'patch' | 'put';
  const ROUTES: [Method, string, readonly Role[]][] = [
    // Employees: reads stay open; writes Owner and Manager; salary, documents and identity Owner and Accounts.
    ['get', '/employees', ALL],
    ['get', '/employees/org-tree', ALL],
    ['get', `/employees/${anyId}`, ALL],
    ['get', '/employees/salary-rule', OWNER_ACCOUNTS],
    ['get', `/employees/${anyId}/changes`, MANAGEMENT],
    ['post', '/employees', MANAGEMENT],
    ['patch', `/employees/${anyId}`, MANAGEMENT],
    ['patch', `/employees/${anyId}/salary`, OWNER_ACCOUNTS],
    ['patch', `/employees/${anyId}/record-access`, ['BOSS']],
    ['post', `/employees/${anyId}/archive`, MANAGEMENT],
    ['post', `/employees/${anyId}/documents`, OWNER_ACCOUNTS],
    ['post', `/employees/${anyId}/documents/${anyId}/archive`, OWNER_ACCOUNTS],
    ['patch', `/employees/${anyId}/identity`, OWNER_ACCOUNTS],
    // Assets: Owner and Manager.
    ['get', '/assets', MANAGEMENT],
    ['post', '/assets', MANAGEMENT],
    ['post', `/assets/${anyId}/archive`, MANAGEMENT],
    ['post', `/employees/${anyId}/assets`, MANAGEMENT],
    ['post', `/employees/${anyId}/assets/${anyId}/return`, MANAGEMENT],
    // Deployments: Owner, Manager, Accounts read; Owner and Manager write; settlement Owner and Accounts.
    ['get', '/deployments', DEPLOY_READ],
    ['get', `/deployments/${anyId}/events`, DEPLOY_READ],
    ['get', `/deployments/${anyId}/contract-impact`, DEPLOY_READ],
    ['post', '/deployments', MANAGEMENT],
    ['post', '/deployments/bulk-exit', MANAGEMENT],
    ['patch', `/deployments/${anyId}`, MANAGEMENT],
    ['post', `/deployments/${anyId}/confirm-joining`, MANAGEMENT],
    ['post', `/deployments/${anyId}/transfer`, MANAGEMENT],
    ['post', `/deployments/${anyId}/exit`, MANAGEMENT],
    ['get', `/deployments/${anyId}/settlement`, OWNER_ACCOUNTS],
    ['post', `/deployments/${anyId}/settlement/calculate`, OWNER_ACCOUNTS],
    ['post', `/deployments/${anyId}/settlement/approve`, OWNER_ACCOUNTS],
    // Attendance: own days stay open; import and export Owner and Manager; team board and presence leads.
    ['get', '/attendance', ALL],
    ['get', '/attendance/today', ALL],
    ['post', '/attendance/import', MANAGEMENT],
    ['get', '/attendance/export/day', MANAGEMENT],
    ['get', '/attendance/export/month', MANAGEMENT],
    ['get', '/attendance/presence', LEADS],
    ['get', '/attendance/team', LEADS],
    ['get', '/attendance/shortfalls', LEADS],
    ['post', `/attendance/shortfalls/${anyId}/approve`, LEADS],
    ['post', `/attendance/shortfalls/${anyId}/reject`, LEADS],
    // Leaves: own leaves stay open; approve and reject leads.
    ['get', '/leaves', ALL],
    ['get', '/leaves/balances', ALL],
    ['post', `/leaves/${anyId}/approve`, LEADS],
    ['post', `/leaves/${anyId}/reject`, LEADS],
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
    const blocked = people.get('TL')!;
    const regranted = await person('TL');
    const approve = `/leaves/${anyId}/approve`;
    await send('post', approve, blocked.cookie).expect(404);
    await setPermission(ownerCookie, {
      role: 'TL',
      module: 'leaves',
      action: 'approve',
      effect: 'DENY',
    }).expect(200);
    await send('post', approve, blocked.cookie).expect(403);
    await send('post', approve, regranted.cookie).expect(403);
    // Their own leaves, the rest of attendance and the Owner are untouched.
    await send('get', '/leaves', blocked.cookie).expect(200);
    await send('get', '/attendance/team', blocked.cookie).expect(200);
    await send('post', approve, ownerCookie).expect(404);

    await setPermission(ownerCookie, {
      userId: regranted.id,
      module: 'leaves',
      action: 'approve',
      effect: 'GRANT',
    }).expect(200);
    await send('post', approve, regranted.cookie).expect(404);
    await send('post', approve, blocked.cookie).expect(403);

    await setPermission(ownerCookie, {
      role: 'TL',
      module: 'leaves',
      action: 'approve',
      effect: 'DEFAULT',
    }).expect(200);
    await send('post', approve, blocked.cookie).expect(404);
  });

  it('a personal block closes one action of each module for that person only', async () => {
    const manager = people.get('MANAGER')!;
    const other = await person('MANAGER');
    const accounts = people.get('ACCOUNTS')!;
    const tl = people.get('TL')!;
    const cases: [string, string, string, Method, string, string][] = [
      [manager.id, 'employees', 'create', 'post', '/employees', manager.cookie],
      [
        manager.id,
        'employee_history',
        'view',
        'get',
        `/employees/${anyId}/changes`,
        manager.cookie,
      ],
      [manager.id, 'assets', 'view', 'get', '/assets', manager.cookie],
      [
        manager.id,
        'deployments',
        'view',
        'get',
        '/deployments',
        manager.cookie,
      ],
      [
        manager.id,
        'attendance',
        'export',
        'get',
        '/attendance/export/day',
        manager.cookie,
      ],
      [
        accounts.id,
        'employee_salary',
        'edit',
        'get',
        '/employees/salary-rule',
        accounts.cookie,
      ],
      [
        accounts.id,
        'employee_documents',
        'create',
        'post',
        `/employees/${anyId}/documents`,
        accounts.cookie,
      ],
      [
        accounts.id,
        'employee_identity',
        'edit',
        'patch',
        `/employees/${anyId}/identity`,
        accounts.cookie,
      ],
      [
        accounts.id,
        'deployment_settlement',
        'view',
        'get',
        `/deployments/${anyId}/settlement`,
        accounts.cookie,
      ],
      [tl.id, 'attendance', 'view', 'get', '/attendance/team', tl.cookie],
      [
        tl.id,
        'attendance_shortfalls',
        'view',
        'get',
        '/attendance/shortfalls',
        tl.cookie,
      ],
    ];
    for (const [userId, module, action, method, path, cookie] of cases) {
      expect((await send(method, path, cookie)).status).not.toBe(403);
      await setPermission(ownerCookie, {
        userId,
        module,
        action,
        effect: 'DENY',
      }).expect(200);
      await send(method, path, cookie).expect(403);
    }
    await send('post', '/employees', other.cookie).expect(400);
    await send('get', '/assets', other.cookie).expect(200);
    // Self-service stays open whatever is blocked: the directory, their own attendance and leaves.
    await send('get', '/employees', manager.cookie).expect(200);
    await send('get', '/attendance', tl.cookie).expect(200);
    await send('get', '/leaves', tl.cookie).expect(200);
    // A block on the settlement leaves Accounts' deployment list alone.
    await send('get', '/deployments', accounts.cookie).expect(200);
  });

  it('a grant can never reach a role the route did not let in before', async () => {
    const refused: [Role, string, string][] = [
      ['TL', 'employees', 'create'],
      ['ACCOUNTS', 'employees', 'edit'],
      ['TL', 'employee_history', 'view'],
      ['MANAGER', 'employee_salary', 'edit'],
      ['MANAGER', 'employee_documents', 'create'],
      ['RECRUITER', 'employee_identity', 'edit'],
      ['ACCOUNTS', 'assets', 'view'],
      ['TL', 'assets', 'assign'],
      ['TL', 'deployments', 'view'],
      ['ACCOUNTS', 'deployments', 'edit'],
      ['MANAGER', 'deployment_settlement', 'approve'],
      ['TL', 'attendance', 'create'],
      ['RECRUITER', 'attendance', 'view'],
      ['ACCOUNTS', 'leaves', 'approve'],
      ['RECRUITER', 'attendance_shortfalls', 'approve'],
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
    const modules = [
      'employees',
      'employee_history',
      'employee_salary',
      'employee_documents',
      'employee_identity',
      'assets',
      'deployments',
      'deployment_settlement',
      'attendance',
      'leaves',
      'attendance_shortfalls',
    ];
    const res = await send(
      'get',
      '/permissions/me',
      people.get('RECRUITER')!.cookie,
    ).expect(200);
    const pairs = (res.body.items as { module: string; action: string }[])
      .filter((i) => modules.includes(i.module))
      .map((i) => `${i.module}.${i.action}`);
    expect(pairs).toEqual([
      'employees.create',
      'employees.edit',
      'employees.delete',
      'employee_history.view',
      'employee_salary.edit',
      'employee_documents.create',
      'employee_documents.delete',
      'employee_identity.edit',
      'assets.view',
      'assets.create',
      'assets.delete',
      'assets.assign',
      'deployments.view',
      'deployments.create',
      'deployments.edit',
      'deployment_settlement.view',
      'deployment_settlement.create',
      'deployment_settlement.approve',
      'attendance.view',
      'attendance.create',
      'attendance.export',
      'leaves.approve',
      'attendance_shortfalls.view',
      'attendance_shortfalls.approve',
    ]);
  });
});
