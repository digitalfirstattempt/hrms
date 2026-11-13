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

describe('Subscriptions: an agency Owner’s own lifecycle (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];

  const send = async (
    user: TestUser,
    method: 'get' | 'post',
    url: string,
    body: object = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${url}`)
      .set('Cookie', await sessionFor(user));
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body);
  };

  async function newOwner(label: string) {
    const agency = await prisma.agency.create({ data: { name: label } });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    const manager = await createDeepa('MANAGER', boss.id, {
      agencyId: agency.id,
    });
    return { agency, boss, manager };
  }
  const choose = (planCode: string, interval = 'MONTHLY') => ({
    planCode,
    interval,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.agencySubscription.updateMany({
      where: { agencyId: { in: agencyIds } },
      data: { status: 'CANCELLED' },
    });
    await deleteAgencySubscriptions(prisma, agencyIds);
    const subs = await prisma.agencySubscription.findMany({
      where: { agencyId: { in: agencyIds } },
      select: { id: true },
    });
    await prisma.subscriptionChange.deleteMany({
      where: { subscriptionId: { in: subs.map((s) => s.id) } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('is the Owner’s alone: a Manager is 403 on every self-service route', async () => {
    const { manager } = await newOwner('Deepa Sub Roles');
    for (const [method, url] of [
      ['get', '/subscription'],
      ['get', '/subscription/plans'],
      ['get', '/subscription/changes'],
      ['post', '/subscription/subscribe'],
      ['post', '/subscription/change'],
      ['post', '/subscription/cancel'],
      ['post', '/subscription/resume'],
      ['post', '/subscription/renew'],
    ] as const) {
      const res = await send(manager, method, url, choose('STARTER'));
      expect(res.status, `${method} ${url}`).toBe(403);
    }
    expect((await send(manager, 'get', '/subscription/access')).status).toBe(
      200,
    );
  });

  it('refuses every paid step on a trial, ends the trial at once on cancel, and refuses a second cancel', async () => {
    const { agency, boss } = await newOwner('Deepa Sub Trial');
    const trial = await send(boss, 'get', '/subscription');
    expect(trial.status).toBe(200);
    expect(trial.body.status).toBe('TRIALING');
    for (const [url, body] of [
      ['/subscription/change', choose('STARTER')],
      ['/subscription/renew', {}],
      ['/subscription/resume', {}],
    ] as const) {
      const res = await send(boss, 'post', url, body);
      expect(res.status, url).toBe(409);
    }
    expect(
      (await send(boss, 'post', '/subscription/subscribe', choose('NOPE')))
        .status,
    ).toBe(400);
    expect(
      (
        await send(
          boss,
          'post',
          '/subscription/subscribe',
          choose('STARTER', 'WEEKLY'),
        )
      ).status,
    ).toBe(400);

    const cancelled = await send(boss, 'post', '/subscription/cancel');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    const row = await prisma.agencySubscription.findUniqueOrThrow({
      where: { agencyId: agency.id },
    });
    expect(row.status).toBe('CANCELLED');
    expect(row.cancelledAt).not.toBeNull();
    expect((await send(boss, 'post', '/subscription/cancel')).status).toBe(409);
    const log = await send(boss, 'get', '/subscription/changes');
    expect(log.body.items.map((c: { action: string }) => c.action)).toContain(
      'CANCELLED',
    );
  });

  it('walks a paid subscription: same plan, scheduled downgrade once, upgrade, cancel at period end, resume and renew rules', async () => {
    const { boss } = await newOwner('Deepa Sub Paid');
    const first = await send(
      boss,
      'post',
      '/subscription/subscribe',
      choose('GROWTH'),
    );
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.status).toBe('ACTIVE');

    const same = await send(
      boss,
      'post',
      '/subscription/change',
      choose('GROWTH'),
    );
    expect(same.status).toBe(409);
    expect(same.body.message).toBe(
      'You are already on this plan and billing interval.',
    );
    const down = await send(
      boss,
      'post',
      '/subscription/change',
      choose('STARTER'),
    );
    expect(down.status, JSON.stringify(down.body)).toBe(200);
    const twice = await send(
      boss,
      'post',
      '/subscription/change',
      choose('STARTER'),
    );
    expect(twice.status).toBe(409);
    expect(twice.body.message).toBe(
      'This change is already scheduled for your next renewal.',
    );
    // Choosing the plan already on withdraws the scheduled change.
    const withdrawn = await send(
      boss,
      'post',
      '/subscription/change',
      choose('GROWTH'),
    );
    expect(withdrawn.status).toBe(200);
    expect(
      await prisma.subscriptionChange.count({
        where: { action: 'CHANGE_UNSCHEDULED' },
      }),
    ).toBeGreaterThanOrEqual(1);

    const yearly = await send(
      boss,
      'post',
      '/subscription/change',
      choose('GROWTH', 'YEARLY'),
    );
    expect(yearly.status, JSON.stringify(yearly.body)).toBe(200);

    const cancel = await send(boss, 'post', '/subscription/cancel');
    expect(cancel.status).toBe(200);
    expect(cancel.body.cancelAtPeriodEnd).toBe(true);
    const again = await send(boss, 'post', '/subscription/cancel');
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(
      'Your subscription is already set to end with this period.',
    );
    const renew = await send(boss, 'post', '/subscription/renew');
    expect(renew.status).toBe(409);
    expect(renew.body.message).toBe(
      'Withdraw the cancellation first, then renew.',
    );
    const resumed = await send(boss, 'post', '/subscription/resume');
    expect(resumed.status).toBe(200);
    expect(resumed.body.cancelAtPeriodEnd).toBe(false);
    expect((await send(boss, 'post', '/subscription/resume')).status).toBe(409);
    // Inside the renew window, renewing now starts the next period.
    const renewed = await send(boss, 'post', '/subscription/renew');
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(200);
    expect(renewed.body.status).toBe('ACTIVE');
  });
});
