import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  type AccessInput,
  accessOf,
  hasLapsed,
} from './../src/subscriptions/access-rules.js';
import { subscriptionNoticeMail } from './../src/subscriptions/subscription-notice-mail.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY = 86_400_000;
const now = new Date('2026-06-15T10:00:00.000Z');
const at = (days: number) => new Date(now.getTime() + days * DAY);
const input = (over: Partial<AccessInput> = {}): AccessInput => ({
  status: 'ACTIVE',
  currentPeriodEnd: at(20),
  cancelAtPeriodEnd: false,
  graceUntil: null,
  overdueSince: null,
  agencySuspended: false,
  lengths: { graceDays: 5, restrictedDays: 10 },
  ...over,
});

describe('Subscriptions: access rules and notice mail (e2e suite)', () => {
  it('is full while a period runs, with a notice only when it will not renew and ends soon', () => {
    expect(accessOf(input(), now)).toMatchObject({
      state: 'FULL',
      notice: null,
    });
    expect(accessOf(input({ cancelAtPeriodEnd: true }), now)).toMatchObject({
      state: 'FULL',
      notice: null,
    });
    expect(
      accessOf(
        input({ cancelAtPeriodEnd: true, currentPeriodEnd: at(3) }),
        now,
      ),
    ).toMatchObject({ state: 'FULL', notice: 'PLAN_ENDING' });
    expect(
      accessOf(input({ status: 'TRIALING', currentPeriodEnd: at(2) }), now),
    ).toMatchObject({ state: 'FULL', notice: 'TRIAL_ENDING' });
    expect(
      accessOf(input({ status: 'TRIALING', currentPeriodEnd: at(60) }), now),
    ).toMatchObject({
      notice: null,
    });
  });

  it('walks a lapsed agency through grace, read-only and suspended, and honours a reactivation grace', () => {
    const lapsed = input({ status: 'EXPIRED', currentPeriodEnd: at(-1) });
    expect(accessOf(lapsed, now)).toMatchObject({
      state: 'GRACE',
      nextState: 'RESTRICTED',
    });
    expect(
      accessOf({ ...lapsed, currentPeriodEnd: at(-7) }, now),
    ).toMatchObject({
      state: 'RESTRICTED',
      nextState: 'SUSPENDED',
    });
    expect(
      accessOf({ ...lapsed, currentPeriodEnd: at(-30) }, now),
    ).toMatchObject({
      state: 'SUSPENDED',
      nextState: null,
      nextStateAt: null,
    });
    expect(
      accessOf(
        { ...lapsed, currentPeriodEnd: at(-30), graceUntil: at(1) },
        now,
      ),
    ).toMatchObject({ state: 'GRACE' });
    expect(
      accessOf(
        { ...lapsed, currentPeriodEnd: at(-30), graceUntil: at(-29) },
        now,
      ),
    ).toMatchObject({ state: 'SUSPENDED' });
    expect(accessOf(input({ agencySuspended: true }), now)).toMatchObject({
      state: 'SUSPENDED',
      notice: 'SUSPENDED_BY_PLATFORM',
    });
  });

  it('counts an overdue platform invoice as a lapse and starts it at the earlier day', () => {
    expect(hasLapsed(input({ overdueSince: at(1) }), now)).toBe(false);
    expect(hasLapsed(input({ overdueSince: at(-1) }), now)).toBe(true);
    // The invoice went overdue while the paid period still ran: the lapse starts then.
    expect(
      accessOf(input({ overdueSince: at(-2), currentPeriodEnd: at(20) }), now),
    ).toMatchObject({ state: 'GRACE', periodEnd: at(-2) });
    // Both lapsed: the earlier of the two starts it.
    expect(
      accessOf(
        input({
          status: 'CANCELLED',
          overdueSince: at(-9),
          currentPeriodEnd: at(-3),
        }),
        now,
      ),
    ).toMatchObject({ periodEnd: at(-9) });
    expect(
      accessOf(
        input({
          status: 'CANCELLED',
          overdueSince: at(-3),
          currentPeriodEnd: at(-9),
        }),
        now,
      ),
    ).toMatchObject({ periodEnd: at(-9) });
    expect(
      hasLapsed(input({ status: 'TRIALING', currentPeriodEnd: at(-1) }), now),
    ).toBe(true);
    expect(
      hasLapsed(
        input({ cancelAtPeriodEnd: true, currentPeriodEnd: at(-1) }),
        now,
      ),
    ).toBe(true);
    expect(hasLapsed(input({ currentPeriodEnd: at(-1) }), now)).toBe(false);
  });

  it('writes each expiry mail for a trial or a plan, with the grace sentence in the right shape', () => {
    const base = {
      to: 'deepa@example.test',
      ownerName: 'Deepa',
      agencyName: 'Deepa Staffing',
      periodEnd: new Date('2026-06-30T00:00:00.000Z'),
      link: 'http://localhost/subscription',
    };
    const text = (extra: object) =>
      subscriptionNoticeMail({
        ...base,
        kind: 'LAPSED',
        trial: true,
        graceDays: 1,
        ...extra,
      }).text;
    expect(text({})).toContain('keeps working for 1 day.');
    expect(text({ graceDays: 7 })).toContain('keeps working for 7 days.');
    expect(text({ graceDays: 0 })).toContain('The workspace is now read only');
    const plan = subscriptionNoticeMail({
      ...base,
      kind: 'LAPSED',
      trial: false,
      graceDays: 3,
    });
    expect(plan.subject).toBe('The plan of Deepa Staffing has ended');
    const soon = subscriptionNoticeMail({
      ...base,
      kind: 'EXPIRING_7',
      trial: true,
      graceDays: 3,
    });
    expect(soon.subject).toContain('trial');
    const tomorrow = subscriptionNoticeMail({
      ...base,
      kind: 'EXPIRING_1',
      trial: false,
      graceDays: 3,
    });
    expect(tomorrow.text).toContain('Deepa Staffing');
  });
});

describe('Subscriptions: platform plans and admin (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: TestUser;
  let agencyBoss: TestUser;
  let agencyId: string;
  const agencyIds: string[] = [];
  const planIds: string[] = [];
  const code = `C${Date.now().toString(36).toUpperCase()}`;

  const send = async (
    user: TestUser,
    method: 'get' | 'post' | 'put',
    url: string,
    body: object = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${url}`)
      .set('Cookie', await sessionFor(user));
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'e2e').send(body);
  };
  const plan = (over: object = {}) => ({
    code,
    name: 'Deepa coverage plan',
    description: 'For the coverage run.',
    monthlyPaise: 100_000,
    yearlyPaise: 1_000_000,
    ...over,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    admin = await createDeepa('BOSS', null, { platformAdmin: true });
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Subscription Coverage' },
    });
    agencyId = agency.id;
    agencyIds.push(agency.id);
    agencyBoss = await createDeepa('BOSS', null, { agencyId });
    await send(agencyBoss, 'get', '/subscription').then((r) =>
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

  it('refuses an agency Owner on every platform plan and subscription route (403)', async () => {
    const id = randomUUID();
    for (const [method, url, body] of [
      ['get', '/platform/subscription-plans', {}],
      ['post', '/platform/subscription-plans', plan()],
      ['put', `/platform/subscription-plans/${id}`, { name: 'x' }],
      ['get', '/platform/subscription-plans/changes', {}],
      ['get', '/platform/subscriptions', {}],
      ['post', `/platform/subscriptions/${agencyId}/extend-trial`, { days: 1 }],
      [
        'post',
        `/platform/subscriptions/${agencyId}/grant-comp`,
        { days: 1, reason: 'x' },
      ],
    ] as const) {
      const res = await send(agencyBoss, method, url, body);
      expect(res.status, `${method} ${url}`).toBe(403);
    }
  });

  it('creates a plan after the last one when no order is given, and refuses bad bodies and a repeated code', async () => {
    const bad = async (body: object) =>
      send(admin, 'post', '/platform/subscription-plans', body);
    expect((await bad(plan({ code: 'lower' }))).status).toBe(400);
    expect((await bad(plan({ name: '' }))).status).toBe(400);
    expect((await bad(plan({ monthlyPaise: -1 }))).status).toBe(400);
    expect((await bad(plan({ maxSeats: 0 }))).status).toBe(400);
    expect((await bad(plan({ sortOrder: 5000 }))).status).toBe(400);
    expect((await bad({ ...plan(), extra: 1 })).status).toBe(400);

    const before = await prisma.subscriptionPlan.aggregate({
      _max: { sortOrder: true },
    });
    const made = await bad(
      plan({ maxSeats: 3, maxApiCalls: 0, active: false }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    planIds.push(made.body.id);
    expect(made.body).toMatchObject({
      code,
      sortOrder: (before._max.sortOrder ?? 0) + 1,
      active: false,
      maxSeats: 3,
      maxBranches: null,
      maxApiCalls: 0,
    });
    const dup = await bad(plan({ name: 'Again' }));
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe(
      'A plan with this code or order already exists.',
    );
    const clash = await bad(
      plan({ code: `${code}X`, sortOrder: made.body.sortOrder }),
    );
    expect(clash.status).toBe(409);
    expect(
      await prisma.subscriptionPlanChange.count({
        where: { planId: made.body.id },
      }),
    ).toBe(1);
  });

  it('edits only what changed, says so when nothing did, and logs it', async () => {
    const created = await prisma.subscriptionPlan.findFirstOrThrow({
      where: { code },
    });
    const put = (body: object, id = created.id) =>
      send(admin, 'put', `/platform/subscription-plans/${id}`, body);
    expect((await put({ name: 'x' }, randomUUID())).status).toBe(404);
    expect((await put({ name: 'x' }, 'nope')).status).toBe(400);
    const same = await put({ name: created.name, maxSeats: created.maxSeats });
    expect(same.status).toBe(400);
    expect(same.body.message).toBe('Nothing was changed.');
    expect((await put({})).status).toBe(400);
    const noName = await put({ name: null });
    expect(noName.status).toBe(400);
    expect(noName.body.message).toContain('Enter the plan name.');
    expect((await put({ description: null })).status).toBe(400);
    expect((await put({ code: 'NEW' })).status).toBe(400);

    const ok = await put({
      name: 'Deepa renamed plan',
      maxSeats: null,
      active: true,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      name: 'Deepa renamed plan',
      maxSeats: null,
      active: true,
    });
    const everything = await send(
      admin,
      'get',
      '/platform/subscription-plans/changes?pageSize=100',
    );
    expect(everything.status).toBe(200);
    const mine = everything.body.items.filter(
      (c: { planCode: string }) => c.planCode === code,
    );
    expect(mine).toHaveLength(2);
    const log = { body: { items: mine } };
    expect(log.body.items[0]).toMatchObject({
      action: 'UPDATED',
      planCode: code,
      fromValue: { name: 'Deepa coverage plan', maxSeats: 3, active: false },
      toValue: { name: 'Deepa renamed plan', maxSeats: null, active: true },
      changedBy: { id: admin.id },
    });
    expect(
      (await send(admin, 'get', '/platform/subscription-plans/changes?page=0'))
        .status,
    ).toBe(400);
    const list = await send(
      admin,
      'get',
      '/platform/subscription-plans?pageSize=100',
    );
    expect(list.body.items.some((p: { code: string }) => p.code === code)).toBe(
      true,
    );
  });

  it('never switches off the plan new agencies start their trial on (409)', async () => {
    const trial = await prisma.subscriptionPlan.findFirstOrThrow({
      where: { code: 'GROWTH' },
    });
    const res = await send(
      admin,
      'put',
      `/platform/subscription-plans/${trial.id}`,
      {
        active: false,
      },
    );
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('cannot be switched off');
    expect(
      (
        await prisma.subscriptionPlan.findUniqueOrThrow({
          where: { id: trial.id },
        })
      ).active,
    ).toBe(true);
  });

  it('extends a trial from the later of its end and now, with a reason kept, and grants free days to a paid period', async () => {
    const sub = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    expect(sub.status).toBe('TRIALING');
    const ext = (body: object, id = agencyId) =>
      send(admin, 'post', `/platform/subscriptions/${id}/extend-trial`, body);
    expect((await ext({ days: 0 })).status).toBe(400);
    expect((await ext({ days: 2.5 })).status).toBe(400);
    expect((await ext({ days: 5000 })).status).toBe(400);
    expect((await ext({ days: 3 }, randomUUID())).status).toBe(404);
    expect((await ext({ days: 3 }, 'nope')).status).toBe(400);

    // A trial whose end already passed starts counting from today.
    const past = new Date(Date.now() - 10 * DAY);
    await prisma.agencySubscription.update({
      where: { agencyId },
      data: {
        currentPeriodStart: new Date(past.getTime() - 14 * DAY),
        currentPeriodEnd: past,
        trialEndsAt: past,
      },
    });
    const late = await ext({ days: 4, note: '  Waiting on the owner. ' });
    expect(late.status).toBe(204);
    const after = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    expect(after.currentPeriodEnd.getTime()).toBeGreaterThan(
      Date.now() + 3 * DAY,
    );
    expect(after.currentPeriodEnd.getTime()).toBeLessThan(Date.now() + 5 * DAY);
    // A trial still running adds to its own end.
    const first = after.currentPeriodEnd.getTime();
    expect((await ext({ days: 2 })).status).toBe(204);
    const running = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    expect(running.currentPeriodEnd.getTime()).toBe(first + 2 * DAY);
    const changes = await prisma.subscriptionChange.findMany({
      where: { subscriptionId: sub.id, action: 'TRIAL_EXTENDED' },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes).toHaveLength(2);
    expect(changes[0].toValue).toMatchObject({
      days: 4,
      reason: 'Waiting on the owner.',
    });
    expect(changes[1].toValue).not.toHaveProperty('reason');
    expect(changes[0].changedById).toBe(admin.id);

    // Free days need an active subscription.
    const comp = (body: object) =>
      send(
        admin,
        'post',
        `/platform/subscriptions/${agencyId}/grant-comp`,
        body,
      );
    expect((await comp({ days: 5, reason: 'Goodwill' })).status).toBe(409);
    expect((await comp({ days: 5 })).status).toBe(400);
    const plan = await prisma.subscriptionPlan.findFirstOrThrow({
      where: { code: 'STARTER' },
    });
    await prisma.agencySubscription.update({
      where: { agencyId },
      data: {
        status: 'ACTIVE',
        planId: plan.id,
        currentPeriodStart: new Date(past.getTime() - 14 * DAY),
        currentPeriodEnd: past,
      },
    });
    expect((await ext({ days: 2 })).status).toBe(409);
    expect((await comp({ days: 5, reason: 'Goodwill' })).status).toBe(204);
    const granted = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId },
    });
    expect(granted.currentPeriodEnd.getTime()).toBeGreaterThan(
      Date.now() + 4 * DAY,
    );
    expect(granted.currentPeriodEnd.getTime()).toBeLessThan(
      Date.now() + 6 * DAY,
    );
    const log = await prisma.subscriptionChange.findFirstOrThrow({
      where: { subscriptionId: sub.id, action: 'COMP_GRANTED' },
    });
    expect(log.toValue).toMatchObject({ days: 5, reason: 'Goodwill' });

    const subs = await send(
      admin,
      'get',
      '/platform/subscriptions?pageSize=100',
    );
    expect(subs.status).toBe(200);
  });
});
