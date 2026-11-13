import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Minimum billing exception requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  const cookies = {} as Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl',
    string
  >;
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  const makeClient = async (
    commercialModel: 'PER_HEAD' | 'RETAINER' = 'PER_HEAD',
  ) => {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        commercialModel,
        feePaise: 200_000,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  };
  const base = (clientId: string, rest = '') =>
    `/clients/${clientId}/billing-minimum${rest}`;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    cookies.boss = await sessionFor(boss);
    cookies.manager = await sessionFor(manager);
    cookies.otherManager = await sessionFor(otherManager);
    cookies.accounts = await sessionFor(accounts);
    cookies.tl = await sessionFor(tl);
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.clientBillingMinimumRequest.deleteMany({ where: mine });
    await prisma.clientBillingMinimumChange.deleteMany({ where: mine });
    await prisma.clientBillingMinimumException.deleteMany({ where: mine });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a Manager request waits; the Owner approval makes the exception', async () => {
    const client = await makeClient();
    const asked = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2026-10',
      kind: 'WAIVED',
      reason: 'Deepa site ramp-up',
    });
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({
      status: 'PENDING',
      kind: 'WAIVED',
      month: '2026-10-01',
    });
    // Nothing applies yet.
    const before = await get(cookies.boss, base(client.id, '/exceptions'));
    expect(before.body.total).toBe(0);
    // A Manager cannot decide, nor can Accounts or a second pending request for the month stand.
    for (const who of ['manager', 'accounts', 'tl'] as const) {
      expect(
        (
          await post(
            cookies[who],
            base(client.id, `/requests/${asked.body.id}/approve`),
          )
        ).status,
        who,
      ).toBe(403);
    }
    expect(
      (
        await post(cookies.manager, base(client.id, '/requests'), {
          month: '2026-10',
          kind: 'WAIVED',
          reason: 'again',
        })
      ).status,
    ).toBe(409);

    const approved = await post(
      cookies.boss,
      base(client.id, `/requests/${asked.body.id}/approve`),
      { note: 'ok' },
    );
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      decisionNote: 'ok',
      decidedBy: { id: boss.id },
    });
    const after = await get(cookies.boss, base(client.id, '/exceptions'));
    expect(after.body.total).toBe(1);
    expect(after.body.items[0]).toMatchObject({
      month: '2026-10-01',
      kind: 'WAIVED',
      reason: 'Deepa site ramp-up',
    });
    // Decided once.
    expect(
      (
        await post(
          cookies.boss,
          base(client.id, `/requests/${asked.body.id}/approve`),
        )
      ).status,
    ).toBe(409);
    const changes = await get(cookies.boss, base(client.id, '/changes'));
    const actions = changes.body.items.map((c: { action: string }) => c.action);
    expect(actions).toEqual(
      expect.arrayContaining(['REQUEST_SUBMITTED', 'EXCEPTION_ADDED']),
    );
  });

  it('a rejection needs a reason and applies nothing; an override carries its figures', async () => {
    const client = await makeClient();
    const asked = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2026-11',
      kind: 'OVERRIDE',
      minMonthlyPaise: 500_000,
      reason: 'Lower this month',
    });
    expect(asked.status).toBe(201);
    const url = base(client.id, `/requests/${asked.body.id}/reject`);
    expect((await post(cookies.boss, url, {})).status).toBe(400);
    expect((await post(cookies.manager, url, { reason: 'x' })).status).toBe(
      403,
    );
    const rejected = await post(cookies.boss, url, { reason: 'Not agreed' });
    expect(rejected.status).toBe(201);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Not agreed',
    });
    expect(
      (await get(cookies.boss, base(client.id, '/exceptions'))).body.total,
    ).toBe(0);
    // The month is free to ask again.
    const again = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2026-11',
      kind: 'OVERRIDE',
      minMonthlyPaise: 400_000,
      reason: 'Second try',
    });
    expect(again.status).toBe(201);
    const approved = await post(
      cookies.boss,
      base(client.id, `/requests/${again.body.id}/approve`),
    );
    expect(approved.status).toBe(201);
    const ex = await get(cookies.boss, base(client.id, '/exceptions'));
    expect(ex.body.items[0]).toMatchObject({
      kind: 'OVERRIDE',
      minMonthlyPaise: 400_000,
    });
  });

  it('only the requester withdraws; scope and validation hold', async () => {
    const client = await makeClient();
    const bad = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2026-12',
      kind: 'WAIVED',
      minMonthlyPaise: 100,
      reason: 'x',
    });
    expect(bad.status).toBe(400);
    const none = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2026-12',
      kind: 'OVERRIDE',
      reason: 'x',
    });
    expect(none.status).toBe(400);
    // Outside the Manager's clients: 404; the Owner has no request route of their own.
    const body = { month: '2026-12', kind: 'WAIVED', reason: 'x' };
    expect(
      (await post(cookies.otherManager, base(client.id, '/requests'), body))
        .status,
    ).toBe(404);
    expect(
      (await post(cookies.boss, base(client.id, '/requests'), body)).status,
    ).toBe(403);
    const asked = await post(
      cookies.manager,
      base(client.id, '/requests'),
      body,
    );
    expect(asked.status).toBe(201);
    expect(
      (await get(cookies.otherManager, base(client.id, '/requests'))).status,
    ).toBe(404);
    expect(
      (await get(cookies.accounts, base(client.id, '/requests'))).status,
    ).toBe(200);
    expect((await get(cookies.tl, base(client.id, '/requests'))).status).toBe(
      403,
    );
    const w = base(client.id, `/requests/${asked.body.id}/withdraw`);
    expect((await post(cookies.otherManager, w)).status).toBe(404);
    const done = await post(cookies.manager, w);
    expect(done.status).toBe(201);
    expect(done.body.status).toBe('WITHDRAWN');
    expect((await post(cookies.manager, w)).status).toBe(409);
    expect(
      (
        await post(
          cookies.boss,
          base(client.id, `/requests/${asked.body.id}/approve`),
        )
      ).status,
    ).toBe(409);
    const pending = await get(
      cookies.boss,
      base(client.id, '/requests?status=PENDING'),
    );
    expect(pending.body.total).toBe(0);
  });

  it('approval is refused when the month already has an exception, and the request stays pending', async () => {
    const client = await makeClient();
    const asked = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2027-01',
      kind: 'WAIVED',
      reason: 'x',
    });
    expect(asked.status).toBe(201);
    // The Owner adds the month's exception directly in the meantime.
    expect(
      (
        await post(cookies.boss, base(client.id, '/exceptions'), {
          month: '2027-01',
          kind: 'WAIVED',
          reason: 'direct',
        })
      ).status,
    ).toBe(201);
    const res = await post(
      cookies.boss,
      base(client.id, `/requests/${asked.body.id}/approve`),
    );
    expect(res.status).toBe(409);
    const list = await get(cookies.boss, base(client.id, '/requests'));
    expect(list.body.items[0].status).toBe('PENDING');
  });

  it('a request the fee model could never approve is refused up front and queues nothing', async () => {
    const client = await makeClient('RETAINER');
    const res = await post(cookies.manager, base(client.id, '/requests'), {
      month: '2027-03',
      kind: 'OVERRIDE',
      minMonthlyPaise: 500_000,
      reason: 'x',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    const list = await get(cookies.boss, base(client.id, '/requests'));
    expect(list.body.total).toBe(0);
  });
});
