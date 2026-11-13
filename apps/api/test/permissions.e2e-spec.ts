import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/**
 * T-864 (F-131, D-661): the Owner's permission builder. Overrides are written for one person almost everywhere:
 * a role-level override is visible to every spec file running in parallel, so the only role-level case here sets
 * and removes an override nobody else exercises (Team Lead on the accounting export) with no request in between.
 */
describe('Permission builder (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const send = (
    method: 'get' | 'put' | 'post' | 'patch',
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
    const owned = { managerId: { in: userIds } };
    await prisma.clientApprovalChange.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    await prisma.permissionChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.permissionOverride.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    await prisma.userChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function person(role: Role, reportsToId: string | null = null) {
    const user = await createDeepa(role, reportsToId);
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
    const recruiter = await person('RECRUITER');
    await send('get', '/clients', recruiter.cookie).expect(403);
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'clients',
      action: 'view',
      effect: 'GRANT',
    }).expect(200);
    await send('get', '/clients', recruiter.cookie).expect(200);
    const mine = await send('get', '/permissions/me', recruiter.cookie).expect(
      200,
    );
    expect(mine.body.items).toContainEqual({
      module: 'clients',
      action: 'view',
      allowed: true,
    });
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'clients',
      action: 'view',
      effect: 'DEFAULT',
    }).expect(200);
    await send('get', '/clients', recruiter.cookie).expect(403);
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

  it('a role change that lands while an override is being set never leaves an override for the old role (T-864d)', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    // A role change holds the person's row; the override request starts meanwhile and must wait for it.
    const change = prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: manager.user.id },
        data: { role: 'TL' },
      });
      locked();
      await held;
    });
    await lockTaken;
    const pending = setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'clients',
      action: 'create',
      effect: 'GRANT',
    }).then((res) => res);
    // Release only once Postgres shows the override request waiting on a lock: proves the FOR UPDATE is what held it.
    const deadline = Date.now() + 15_000;
    let waiting = 0;
    while (waiting === 0 && Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%FOR UPDATE%' AND query LIKE '%"users"%'
          AND pid <> pg_backend_pid()`;
      waiting = rows[0]?.n ?? 0;
      if (waiting === 0)
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(waiting).toBeGreaterThan(0);
    release();
    await change;
    const res = await pending;
    // The role is read after the change: a TL cannot be given this action, so nothing is stored.
    expect(res.status).toBe(400);
    expect(
      await prisma.permissionOverride.count({
        where: { userId: manager.user.id },
      }),
    ).toBe(0);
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

  it('payroll routes follow the permission: Accounts by default, a Manager and a Recruiter are refused, a deny closes it', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const recruiter = await person('RECRUITER');
    const accounts = await person('ACCOUNTS');
    for (const path of [
      '/payslips',
      '/payroll-disbursements/reconciliation?month=2026-01',
    ]) {
      await send('get', path, manager.cookie).expect(403);
      await send('get', path, recruiter.cookie).expect(403);
      await send('get', path, accounts.cookie).expect(200);
    }
    await send('post', '/payslips/run', manager.cookie, {
      month: '2026-01',
    }).expect(403);
    await send('post', '/payroll-disbursements/approve', manager.cookie, {
      payslipIds: [],
    }).expect(403);
    // A grant to a role that cannot reach payslips could never work.
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'payroll',
      action: 'view',
      effect: 'GRANT',
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: accounts.user.id,
      module: 'payroll',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send('get', '/payslips', accounts.cookie).expect(403);
    await send(
      'get',
      '/payroll-disbursements/reconciliation?month=2026-01',
      accounts.cookie,
    ).expect(200);
    await setPermission(owner.cookie, {
      userId: accounts.user.id,
      module: 'payroll_disbursements',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send(
      'get',
      '/payroll-disbursements/reconciliation?month=2026-01',
      accounts.cookie,
    ).expect(403);
  });

  it('T-864g: reports and the report builder follow the permission: a Recruiter is refused, a deny closes a Manager, a grant outside the roles is refused', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const recruiter = await person('RECRUITER');
    const tl = await person('TL');
    await send('get', '/reports/workload', recruiter.cookie).expect(403);
    await send('get', '/reports/dropouts', recruiter.cookie).expect(403);
    await send(
      'get',
      '/report-builder/CANDIDATES?columns=name',
      tl.cookie,
    ).expect(403);
    await send(
      'get',
      '/report-builder/CANDIDATES?columns=name',
      manager.cookie,
    ).expect(200);
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'reports',
      action: 'view',
      effect: 'GRANT',
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: tl.user.id,
      module: 'report_builder',
      action: 'view',
      effect: 'GRANT',
    }).expect(400);
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'reports',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send('get', '/reports/workload', manager.cookie).expect(403);
    await send('get', '/reports/workload/export', manager.cookie).expect(403);
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'report_builder',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send(
      'get',
      '/report-builder/CANDIDATES?columns=name',
      manager.cookie,
    ).expect(403);
    await send(
      'get',
      '/report-builder/CANDIDATES/export?columns=name&format=xlsx',
      manager.cookie,
    ).expect(403);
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

  it('refuses a null subject instead of matching the wrong rows', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const base = { module: 'clients', action: 'edit', effect: 'DENY' };
    await setPermission(owner.cookie, { ...base, role: null }).expect(400);
    await setPermission(owner.cookie, { ...base, userId: null }).expect(400);
    await setPermission(owner.cookie, {
      ...base,
      role: null,
      userId: null,
    }).expect(400);
    await setPermission(owner.cookie, {
      ...base,
      role: null,
      userId: manager.user.id,
    }).expect(400);
    await setPermission(owner.cookie, {
      ...base,
      userId: null,
      role: 'MANAGER',
    }).expect(400);
    expect(
      await prisma.permissionChange.count({
        where: { changedById: owner.user.id },
      }),
    ).toBe(0);
  });

  it('a client write cannot be granted to a role that cannot run clients, a block still can', async () => {
    const owner = await person('BOSS');
    for (const role of ['TL', 'ACCOUNTS', 'RECRUITER'] as const) {
      const p = await person(role);
      for (const action of ['create', 'edit', 'delete', 'approve']) {
        await setPermission(owner.cookie, {
          userId: p.user.id,
          module: 'clients',
          action,
          effect: 'GRANT',
        }).expect(400);
      }
    }
    const manager = await person('MANAGER');
    await setPermission(owner.cookie, {
      userId: manager.user.id,
      module: 'clients',
      action: 'delete',
      effect: 'DENY',
    }).expect(200);
  });

  it('a grant never widens the write scope: an override row on Accounts or a TL cannot archive or approve clients', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const accounts = await person('ACCOUNTS');
    const tl = await person('TL', manager.user.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Mills',
        managerId: manager.user.id,
        createdById: manager.user.id,
      },
      select: { id: true },
    });
    // Written straight to the database: the API refuses these grants (above), the write scope must hold anyway.
    for (const who of [accounts, tl]) {
      for (const action of ['delete', 'approve', 'edit']) {
        await prisma.permissionOverride.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            userId: who.user.id,
            module: 'clients',
            action,
            effect: 'GRANT',
            updatedById: owner.user.id,
          },
        });
      }
      await send('post', `/clients/${client.id}/archive`, who.cookie).expect(
        404,
      );
      await send('post', `/clients/${client.id}/approval`, who.cookie, {
        decision: 'APPROVED',
      }).expect(404);
      await send('patch', `/clients/${client.id}`, who.cookie, {
        name: 'Deepa Changed',
      }).expect(404);
    }
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
      select: { archivedAt: true, name: true },
    });
    expect(row).toEqual({ archivedAt: null, name: 'Deepa Mills' });
    // The managing Manager and the Owner still can.
    await send('post', `/clients/${client.id}/approval`, manager.cookie, {
      decision: 'APPROVED',
    }).expect(200);
    const archived = await send(
      'post',
      `/clients/${client.id}/archive`,
      owner.cookie,
    );
    expect(archived.status).toBeLessThan(300);
  });

  it('a role change clears the person overrides with an audit row each', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const recruiter = await person('RECRUITER');
    for (const action of ['view']) {
      await setPermission(owner.cookie, {
        userId: recruiter.user.id,
        module: 'clients',
        action,
        effect: 'GRANT',
      }).expect(200);
    }
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'accounting',
      action: 'export',
      effect: 'GRANT',
    }).expect(200);
    await send('patch', `/employees/${recruiter.user.id}`, owner.cookie, {
      role: 'TL',
      reportsToId: manager.user.id,
    }).expect(200);
    expect(
      await prisma.permissionOverride.count({
        where: { userId: recruiter.user.id },
      }),
    ).toBe(0);
    const rows = await prisma.permissionChange.findMany({
      where: { userId: recruiter.user.id, toEffect: null, fromEffect: 'GRANT' },
      select: { module: true, action: true, changedById: true },
      orderBy: { module: 'asc' },
    });
    expect(rows).toEqual([
      { module: 'accounting', action: 'export', changedById: owner.user.id },
      { module: 'clients', action: 'view', changedById: owner.user.id },
    ]);
    // A change that is not a role change keeps the overrides.
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'clients',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send('patch', `/employees/${recruiter.user.id}`, owner.cookie, {
      shiftStart: '09:00',
      shiftEnd: '18:00',
    }).expect(200);
    expect(
      await prisma.permissionOverride.count({
        where: { userId: recruiter.user.id },
      }),
    ).toBe(1);
  });

  it('the Owner is never limited, even by a row written straight to the database', async () => {
    const owner = await person('BOSS');
    await expect(
      prisma.permissionOverride.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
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
        agencyId: BOOTSTRAP_AGENCY_ID,
        userId: owner.user.id,
        module: 'clients',
        action: 'view',
        effect: 'DENY',
        updatedById: owner.user.id,
      },
    });
    await send('get', '/clients', owner.cookie).expect(200);
  });
  it('T-864b: requirements, vendors, invoices and payments are default-denied for other roles and a personal block closes them', async () => {
    const owner = await person('BOSS');
    const recruiter = await person('RECRUITER');
    const tl = await person('TL');
    const accounts = await person('ACCOUNTS');
    const manager = await person('MANAGER');
    // Default-denied roles get 403.
    await send('get', '/vendors', recruiter.cookie).expect(403);
    await send('get', '/vendors', tl.cookie).expect(403);
    await send('get', '/invoices', recruiter.cookie).expect(403);
    await send('get', '/payments', tl.cookie).expect(403);
    await send('post', '/requirements', recruiter.cookie, {}).expect(403);
    await send('post', '/requirements', accounts.cookie, {}).expect(403);
    await send('get', '/requirements', accounts.cookie).expect(403);
    await send('post', '/vendors', accounts.cookie, {}).expect(403);
    await send('post', '/payments', manager.cookie, {}).expect(403);
    await send('post', '/invoices/eligibility', manager.cookie, {}).expect(403);
    // Defaults still open.
    await send('get', '/requirements', recruiter.cookie).expect(200);
    await send('get', '/vendors', accounts.cookie).expect(200);
    await send('get', '/invoices', manager.cookie).expect(200);
    await send('get', '/payments', accounts.cookie).expect(200);
    // A personal block on one action closes it for that person only.
    for (const [module, path] of [
      ['requirements', '/requirements'],
      ['vendors', '/vendors'],
      ['invoices', '/invoices'],
      ['payments', '/payments'],
    ] as const) {
      await setPermission(owner.cookie, {
        userId: manager.user.id,
        module,
        action: 'view',
        effect: 'DENY',
      }).expect(200);
      await send('get', path, manager.cookie).expect(403);
    }
    await send('get', '/vendors', accounts.cookie).expect(200);
    // A grant cannot reach a role that could never use a write.
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'invoices',
      action: 'create',
      effect: 'GRANT',
    }).expect(400);
  });
  it('T-864e: candidates are default-denied for Accounts and a personal block closes them', async () => {
    const owner = await person('BOSS');
    const accounts = await person('ACCOUNTS');
    const recruiter = await person('RECRUITER');
    const anyId = '00000000-0000-4000-8000-000000000001';
    await send('get', '/candidates', accounts.cookie).expect(403);
    await send('post', '/candidates', accounts.cookie, {}).expect(403);
    await send('patch', `/candidates/${anyId}`, accounts.cookie, {}).expect(
      403,
    );
    await send(
      'post',
      `/candidates/${anyId}/archive`,
      accounts.cookie,
      {},
    ).expect(403);
    await send('get', '/candidates', recruiter.cookie).expect(200);
    await setPermission(owner.cookie, {
      userId: recruiter.user.id,
      module: 'candidates',
      action: 'view',
      effect: 'DENY',
    }).expect(200);
    await send('get', '/candidates', recruiter.cookie).expect(403);
    // The candidate's notes, history and field list close with it.
    await send('get', `/candidates/${anyId}/notes`, recruiter.cookie).expect(
      403,
    );
    await send('get', `/candidates/${anyId}/history`, recruiter.cookie).expect(
      403,
    );
    await send('get', '/candidate-fields', recruiter.cookie).expect(403);
  });
  it('T-864b: a view block also closes the secret reveal, the requirement history and the invoice reconciliation', async () => {
    const owner = await person('BOSS');
    const manager = await person('MANAGER');
    const anyId = '00000000-0000-4000-8000-000000000001';
    const block = (module: 'vendors' | 'requirements' | 'invoices') =>
      setPermission(owner.cookie, {
        userId: manager.user.id,
        module,
        action: 'view',
        effect: 'DENY',
      }).expect(200);
    // Open before the block: the guard passes and the missing record is 404.
    await send('post', `/vendors/${anyId}/identity/reveal`, manager.cookie, {
      field: 'PAN',
    }).expect(404);
    await send(
      'get',
      `/requirements/${anyId}/assignment-changes`,
      manager.cookie,
    ).expect(404);
    await send(
      'get',
      `/invoices/${anyId}/reconciliation`,
      manager.cookie,
    ).expect(404);
    await block('vendors');
    await send('post', `/vendors/${anyId}/identity/reveal`, manager.cookie, {
      field: 'PAN',
    }).expect(403);
    await block('requirements');
    await send(
      'get',
      `/requirements/${anyId}/assignment-changes`,
      manager.cookie,
    ).expect(403);
    await send('get', `/requirements/${anyId}/changes`, manager.cookie).expect(
      403,
    );
    await block('invoices');
    await send(
      'get',
      `/invoices/${anyId}/reconciliation`,
      manager.cookie,
    ).expect(403);
  });
});
