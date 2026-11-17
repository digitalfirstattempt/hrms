import { randomUUID } from 'node:crypto';
import { ExecutionContext, INestApplication } from '@nestjs/common';
import { PLAN_LIMIT_REACHED } from '@fa/shared';
import request from 'supertest';
import { ApiKeyGuard } from './../src/public-api/api-key.guard.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  testPlanSortOrder,
} from './helpers.js';

/** Public API keys and metering (T-1571, D-1100): a keyed call is counted and refused with 402 past the plan's quota. */
describe('Public API metering (e2e, T-1571)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];
  const planIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function agencyOn(maxApiCalls: number | null) {
    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `T1571_${randomUUID().slice(0, 8)}`,
        name: 'Deepa test plan',
        description: 'Test plan',
        monthlyPaise: 0,
        yearlyPaise: 0,
        sortOrder: testPlanSortOrder(),
        active: false,
        maxApiCalls,
      },
    });
    planIds.push(plan.id);
    const agency = await prisma.agency.create({
      data: { name: 'Keys Agency' },
    });
    agencyIds.push(agency.id);
    const now = new Date();
    await prisma.agencySubscription.create({
      data: {
        agencyId: agency.id,
        planId: plan.id,
        interval: 'MONTHLY',
        status: 'ACTIVE',
        pricePaise: 0,
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000),
      },
    });
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    return { agency, boss, cookie: await sessionFor(boss) };
  }

  const makeKey = async (boss: TestUser, cookie: string, name = 'Site') => {
    void boss;
    const res = await http()
      .post('/api/v1/api-keys')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ name });
    return res;
  };
  const ping = (key?: string) => {
    const r = http().get('/api/v1/public/v1/ping');
    return key ? r.set('Authorization', `Bearer ${key}`) : r;
  };
  const used = async (agencyId: string) =>
    (
      await prisma.agencyUsage.findFirst({
        where: { agencyId, kind: 'API_CALLS' },
      })
    )?.count ?? 0;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.apiKeyChange.deleteMany({
      where: { apiKey: { agencyId: { in: agencyIds } } },
    });
    await prisma.apiKey.deleteMany({ where: { agencyId: { in: agencyIds } } });
    await prisma.agencyUsage.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await prisma.subscriptionPlan.deleteMany({
      where: { id: { in: planIds } },
    });
    await app.close();
  });

  it('counts a keyed call and refuses with 402 past the quota', async () => {
    const { agency, boss, cookie } = await agencyOn(2);
    const made = await makeKey(boss, cookie);
    expect(made.status).toBe(201);
    const key = made.body.key as string;
    expect(key.startsWith('fak_')).toBe(true);

    const first = await ping(key);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, agency: 'Keys Agency' });
    expect((await ping(key)).status).toBe(200);
    expect(await used(agency.id)).toBe(2);

    const third = await ping(key);
    expect(third.status).toBe(402);
    expect(third.body.code).toBe(PLAN_LIMIT_REACHED);
    expect(third.body.kind).toBe('API_CALLS');
    expect(await used(agency.id)).toBe(2);
  });

  it('does not count or open for a missing, wrong or revoked key', async () => {
    const { agency, boss, cookie } = await agencyOn(null);
    const made = await makeKey(boss, cookie);
    const key = made.body.key as string;
    expect((await ping()).status).toBe(401);
    expect((await ping('fak_nope')).status).toBe(401);
    expect(await used(agency.id)).toBe(0);
    expect((await ping(key)).status).toBe(200);

    const revoked = await http()
      .post(`/api/v1/api-keys/${made.body.id}/revoke`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    expect(revoked.status).toBe(200);
    expect(revoked.body.revokedAt).not.toBeNull();
    expect((await ping(key)).status).toBe(401);
    expect(await used(agency.id)).toBe(1);
    const again = await http()
      .post(`/api/v1/api-keys/${made.body.id}/revoke`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    expect(again.status).toBe(404);
  });

  it('keeps the key out of the list, and only the Owner manages keys of their own agency', async () => {
    const a = await agencyOn(null);
    const b = await agencyOn(null);
    const made = await makeKey(a.boss, a.cookie);
    const list = await http().get('/api/v1/api-keys').set('Cookie', a.cookie);
    expect(list.body.total).toBe(1);
    expect(JSON.stringify(list.body)).not.toContain(made.body.key);
    const other = await http().get('/api/v1/api-keys').set('Cookie', b.cookie);
    expect(other.body.total).toBe(0);
    const foreign = await http()
      .post(`/api/v1/api-keys/${made.body.id}/revoke`)
      .set('Cookie', b.cookie)
      .set('X-Requested-With', 'fetch');
    expect(foreign.status).toBe(404);

    const manager = await createDeepa('MANAGER', null, {
      agencyId: a.agency.id,
    });
    const denied = await http()
      .get('/api/v1/api-keys')
      .set('Cookie', await sessionFor(manager));
    expect(denied.status).toBe(403);
  });

  it('refuses a suspended agency without counting, and holds a read-only agency to reads', async () => {
    const { agency, boss, cookie } = await agencyOn(null);
    const key = (await makeKey(boss, cookie)).body.key as string;

    await prisma.agency.update({
      where: { id: agency.id },
      data: { status: 'SUSPENDED' },
    });
    const suspended = await ping(key);
    expect(suspended.status).toBe(403);
    expect(suspended.body.code).toBe('AGENCY_SUSPENDED');
    expect(await used(agency.id)).toBe(0);

    await prisma.agency.update({
      where: { id: agency.id },
      data: { status: 'ACTIVE' },
    });
    await prisma.agencySubscription.update({
      where: { agencyId: agency.id },
      data: {
        status: 'EXPIRED',
        currentPeriodStart: new Date(Date.now() - 40 * 86_400_000),
        currentPeriodEnd: new Date(Date.now() - 10 * 86_400_000),
      },
    });
    expect((await ping(key)).status).toBe(200);
    expect(await used(agency.id)).toBe(1);

    // No keyed write route exists yet, so call the guard the way one would reach it.
    const guard = app.get(ApiKeyGuard);
    const post = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          headers: { authorization: `Bearer ${key}` },
        }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(post)).rejects.toMatchObject({
      response: { code: 'AGENCY_RESTRICTED' },
    });
    expect(await used(agency.id)).toBe(1);
  });

  it('writes a change row for a created and a revoked key, and touches lastUsedAt once per window', async () => {
    const { boss, cookie } = await agencyOn(null);
    const made = await makeKey(boss, cookie);
    const key = made.body.key as string;
    await http()
      .post(`/api/v1/api-keys/${made.body.id}/revoke`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    const changes = await prisma.apiKeyChange.findMany({
      where: { apiKeyId: made.body.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes.map((c) => [c.kind, c.changedById])).toEqual([
      ['CREATED', boss.id],
      ['REVOKED', boss.id],
    ]);
    expect(JSON.stringify(changes)).not.toContain(key);

    const second = await makeKey(boss, cookie, 'Second');
    const k2 = second.body.key as string;
    await ping(k2).expect(200);
    const first = await prisma.apiKey.findUniqueOrThrow({
      where: { id: second.body.id },
    });
    expect(first.lastUsedAt).not.toBeNull();
    await ping(k2).expect(200);
    const again = await prisma.apiKey.findUniqueOrThrow({
      where: { id: second.body.id },
    });
    expect(again.lastUsedAt?.getTime()).toBe(first.lastUsedAt?.getTime());
  });
});
