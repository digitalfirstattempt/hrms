import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

interface Plan {
  id: string;
  code: string;
  name: string;
  monthlyPaise: number;
  active: boolean;
  maxSeats: number | null;
}

// T-1520 (D-803): the platform admin edits plans and extends a trial or grants free days; an agency Owner cannot.
describe('Platform subscription admin (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: TestUser;
  let owner: TestUser;
  let agencyId: string;
  const agencyIds: string[] = [];
  const planIds: string[] = [];
  const cookies = new Map<string, string>();
  const code = `T${Date.now().toString(36).toUpperCase()}`;

  const send = async (
    method: 'post' | 'put' | 'get',
    user: TestUser,
    url: string,
    body: object = {},
  ) => {
    if (!cookies.has(user.id)) cookies.set(user.id, await sessionFor(user));
    const req = request(app.getHttpServer())
      [method](`/api/v1${url}`)
      .set('Cookie', cookies.get(user.id) ?? '');
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'e2e').send(body);
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    admin = await createDeepa('BOSS', null, { platformAdmin: true });
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Plans Agency' },
    });
    agencyId = agency.id;
    agencyIds.push(agency.id);
    owner = await createDeepa('BOSS', null, { agencyId: agency.id });
    // Giving the agency its trial: the first signed-in request does it.
    await send('get', owner, '/subscription').then((r) =>
      expect(r.status).toBe(200),
    );
  });

  afterAll(async () => {
    await prisma.subscriptionPlanChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.subscriptionPlan.deleteMany({
      where: { id: { in: planIds } },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('an agency Owner cannot read or change plans, extend a trial or grant days', async () => {
    const plan = await prisma.subscriptionPlan.findFirstOrThrow();
    for (const [method, url, body] of [
      ['get', '/platform/subscription-plans', {}],
      ['get', '/platform/subscription-plans/changes', {}],
      [
        'post',
        '/platform/subscription-plans',
        {
          code: 'NOPE',
          name: 'x',
          description: 'x',
          monthlyPaise: 1,
          yearlyPaise: 1,
        },
      ],
      ['put', `/platform/subscription-plans/${plan.id}`, { name: 'Hacked' }],
      ['post', `/platform/subscriptions/${agencyId}/extend-trial`, { days: 5 }],
      [
        'post',
        `/platform/subscriptions/${agencyId}/grant-comp`,
        { days: 5, reason: 'x' },
      ],
    ] as const) {
      const res = await send(method, owner, url, body);
      expect(res.status).toBe(403);
    }
    const unchanged = await prisma.subscriptionPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(unchanged.name).toBe(plan.name);
  });

  it('a platform admin creates and edits a plan, and each change has a row', async () => {
    const created = await send('post', admin, '/platform/subscription-plans', {
      code,
      name: 'Deepa Plan',
      description: 'A plan for tests.',
      monthlyPaise: 150000,
      yearlyPaise: 1500000,
      sortOrder: 900,
      maxSeats: 5,
    });
    expect(created.status).toBe(201);
    const plan = created.body as Plan;
    planIds.push(plan.id);
    expect(plan.maxSeats).toBe(5);

    const dup = await send('post', admin, '/platform/subscription-plans', {
      code,
      name: 'Again',
      description: 'x',
      monthlyPaise: 1,
      yearlyPaise: 1,
    });
    expect(dup.status).toBe(409);

    const edited = await send(
      'put',
      admin,
      `/platform/subscription-plans/${plan.id}`,
      { monthlyPaise: 199900, maxSeats: null, active: false },
    );
    expect(edited.status).toBe(200);
    expect((edited.body as Plan).monthlyPaise).toBe(199900);
    expect((edited.body as Plan).maxSeats).toBeNull();
    expect((edited.body as Plan).active).toBe(false);

    const same = await send(
      'put',
      admin,
      `/platform/subscription-plans/${plan.id}`,
      { monthlyPaise: 199900 },
    );
    expect(same.status).toBe(400);

    const bad = await send(
      'put',
      admin,
      `/platform/subscription-plans/${plan.id}`,
      { monthlyPaise: -5 },
    );
    expect(bad.status).toBe(400);

    const rows = await prisma.subscriptionPlanChange.findMany({
      where: { planId: plan.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => r.action)).toEqual(['CREATED', 'UPDATED']);
    expect(rows.every((r) => r.changedById === admin.id)).toBe(true);
    expect(rows[1].fromValue).toMatchObject({ monthlyPaise: 150000 });
    expect(rows[1].toValue).toMatchObject({ monthlyPaise: 199900 });

    const log = await send(
      'get',
      admin,
      '/platform/subscription-plans/changes',
    );
    expect(log.status).toBe(200);
    expect((log.body as { total: number }).total).toBeGreaterThanOrEqual(2);
    const list = await send(
      'get',
      admin,
      '/platform/subscription-plans?pageSize=100',
    );
    const listBody = list.body as {
      items: Plan[];
      total: number;
      pageSize: number;
    };
    expect(listBody.items.some((p) => p.id === plan.id)).toBe(true);
    expect(listBody.pageSize).toBe(100);
    expect(listBody.total).toBeGreaterThanOrEqual(listBody.items.length);
    const first = await send(
      'get',
      admin,
      '/platform/subscription-plans?pageSize=1',
    );
    expect((first.body as { items: Plan[] }).items).toHaveLength(1);
  });

  it('an operator raising a plan cap changes what an agency on it sees and may do', async () => {
    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `${code}L`,
        name: 'Deepa Limits Plan',
        description: 'Limits test.',
        monthlyPaise: 0,
        yearlyPaise: 0,
        sortOrder: 950 + Math.floor(Math.random() * 40),
        active: false,
        maxSeats: 1,
        maxAiCalls: 2,
      },
    });
    planIds.push(plan.id);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Caps Agency' },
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
    const usage = async () =>
      (await send('get', boss, '/subscription/usage')).body as {
        limits: { seats: number | null; aiCalls: number | null };
      };
    expect((await usage()).limits).toMatchObject({ seats: 1, aiCalls: 2 });

    const edited = await send(
      'put',
      admin,
      `/platform/subscription-plans/${plan.id}`,
      { maxSeats: 40, maxAiCalls: null },
    );
    expect(edited.status).toBe(200);
    expect((await usage()).limits).toMatchObject({ seats: 40, aiCalls: null });

    const neg = await send(
      'put',
      admin,
      `/platform/subscription-plans/${plan.id}`,
      { maxSeats: -1 },
    );
    expect(neg.status).toBe(400);
    const row = await prisma.subscriptionPlanChange.findFirstOrThrow({
      where: { planId: plan.id, action: 'UPDATED' },
    });
    expect(row.fromValue).toMatchObject({ maxSeats: 1, maxAiCalls: 2 });
    expect(row.toValue).toMatchObject({ maxSeats: 40, maxAiCalls: null });
  });

  it('the trial plan cannot be switched off', async () => {
    const trial = await prisma.subscriptionPlan.findUniqueOrThrow({
      where: { code: 'GROWTH' },
    });
    const res = await send(
      'put',
      admin,
      `/platform/subscription-plans/${trial.id}`,
      { active: false },
    );
    expect(res.status).toBe(409);
  });

  it('a platform admin extends a trial and the change is logged', async () => {
    const before = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    expect(before.status).toBe('TRIALING');
    const res = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/extend-trial`,
      { days: 10, note: 'Deepa asked for more time' },
    );
    expect(res.status).toBe(204);
    const after = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    const gain =
      after.currentPeriodEnd.getTime() - before.currentPeriodEnd.getTime();
    expect(Math.round(gain / 86_400_000)).toBe(10);
    expect(after.trialEndsAt?.getTime()).toBe(after.currentPeriodEnd.getTime());
    const change = await prisma.subscriptionChange.findFirstOrThrow({
      where: { subscriptionId: after.id, action: 'TRIAL_EXTENDED' },
    });
    expect(change.changedById).toBe(admin.id);
    expect(change.toValue).toMatchObject({
      days: 10,
      reason: 'Deepa asked for more time',
    });

    const tooMany = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/extend-trial`,
      { days: 500 },
    );
    expect(tooMany.status).toBe(400);
    const comp = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/grant-comp`,
      { days: 5, reason: 'goodwill' },
    );
    expect(comp.status).toBe(409);
  });

  it('a platform admin grants free days on an active subscription', async () => {
    await prisma.agencySubscription.update({
      where: { agencyId },
      data: { status: 'ACTIVE', trialEndsAt: null },
    });
    const before = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    const noReason = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/grant-comp`,
      { days: 30 },
    );
    expect(noReason.status).toBe(400);
    const res = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/grant-comp`,
      { days: 30, reason: 'Launch partner' },
    );
    expect(res.status).toBe(204);
    const after = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    const gain =
      after.currentPeriodEnd.getTime() - before.currentPeriodEnd.getTime();
    expect(Math.round(gain / 86_400_000)).toBe(30);
    const change = await prisma.subscriptionChange.findFirstOrThrow({
      where: { subscriptionId: after.id, action: 'COMP_GRANTED' },
    });
    expect(change.changedById).toBe(admin.id);
    const again = await send(
      'post',
      admin,
      `/platform/subscriptions/${agencyId}/extend-trial`,
      { days: 3 },
    );
    expect(again.status).toBe(409);
  });
});
