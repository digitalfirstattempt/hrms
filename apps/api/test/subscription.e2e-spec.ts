import { INestApplication } from '@nestjs/common';
import {
  ROLES,
  SUBSCRIPTION_RENEW_WINDOW_DAYS,
  SUBSCRIPTION_TRIAL_DAYS,
} from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { SubscriptionsService } from './../src/subscriptions/subscriptions.service.js';
import {
  addDays,
  addInterval,
} from './../src/subscriptions/subscription-rules.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

interface Sub {
  id: string;
  status: string;
  plan: { code: string; name: string };
  interval: string;
  pricePaise: number;
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  pendingChange: { plan: { code: string }; interval: string } | null;
  nextRenewalPaise: number | null;
}

/** Subscription lifecycle (T-823, F-090, D-680): trial, subscribe, upgrade, downgrade, renewal, cancellation. */
describe('Subscription lifecycle (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let service: SubscriptionsService;
  const agencyIds: string[] = [];
  const cookies = new Map<string, string>();

  const http = () => request(app.getHttpServer());
  const get = (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '');
  const post = (user: TestUser, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookies.get(user.id) ?? '')
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function newAgency(label: string) {
    const agency = await prisma.agency.create({ data: { name: label } });
    agencyIds.push(agency.id);
    const boss = await createDeepa('BOSS', null, { agencyId: agency.id });
    cookies.set(boss.id, await sessionFor(boss));
    return { agency, boss };
  }

  async function sub(user: TestUser): Promise<Sub> {
    const res = await get(user, '/subscription').expect(200);
    return res.body as Sub;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    service = app.get(SubscriptionsService);
  });

  afterAll(async () => {
    // Renewals invoice the new period (T-825), so the platform billing rows go first.
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.platformTransaction.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformCreditNote.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.platformInvoice.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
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
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('only the Owner reads or changes the subscription (403 for every other role)', async () => {
    const { boss } = await newAgency('Roles Agency');
    const others: TestUser[] = [];
    for (const role of ROLES.filter((r) => r !== 'BOSS')) {
      const person = await createDeepa(
        role,
        role === 'MANAGER' ? boss.id : null,
        { agencyId: boss.agencyId },
      );
      cookies.set(person.id, await sessionFor(person));
      others.push(person);
    }
    for (const person of others) {
      await get(person, '/subscription').expect(403);
      await get(person, '/subscription/plans').expect(403);
      await get(person, '/subscription/changes').expect(403);
      await post(person, '/subscription/subscribe', {
        planCode: 'STARTER',
        interval: 'MONTHLY',
      }).expect(403);
      await post(person, '/subscription/cancel').expect(403);
    }
  });

  it('an agency with no subscription starts on a trial; reading again does not start a second', async () => {
    const { boss } = await newAgency('Trial Agency');
    const first = await sub(boss);
    expect(first.status).toBe('TRIALING');
    expect(first.pricePaise).toBe(0);
    expect(first.nextRenewalPaise).toBeNull();
    const days =
      (new Date(first.currentPeriodEnd).getTime() -
        new Date(first.currentPeriodStart).getTime()) /
      86_400_000;
    expect(days).toBe(SUBSCRIPTION_TRIAL_DAYS);
    expect(first.trialEndsAt).toBe(first.currentPeriodEnd);
    const again = await sub(boss);
    expect(again.id).toBe(first.id);
    const log = await get(boss, '/subscription/changes').expect(200);
    expect(
      (log.body as { items: { action: string }[] }).items.map((i) => i.action),
    ).toEqual(['TRIAL_STARTED']);
  });

  it('lists the active plans, smallest first, with prices in paise', async () => {
    const { boss } = await newAgency('Plans Agency');
    const res = await get(boss, '/subscription/plans').expect(200);
    const items = (
      res.body as {
        items: { code: string; monthlyPaise: number; yearlyPaise: number }[];
      }
    ).items;
    expect(items.map((p) => p.code)).toEqual(['STARTER', 'GROWTH', 'SCALE']);
    for (const p of items) {
      expect(Number.isInteger(p.monthlyPaise)).toBe(true);
      expect(p.yearlyPaise).toBeLessThan(p.monthlyPaise * 12);
    }
  });

  it('subscribing ends the trial and starts a paid period at the plan price; subscribing twice is 409', async () => {
    const { boss } = await newAgency('Subscribe Agency');
    await sub(boss);
    const res = await post(boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    const body = res.body as Sub;
    expect(body.status).toBe('ACTIVE');
    expect(body.plan.code).toBe('STARTER');
    expect(body.pricePaise).toBe(499900);
    expect(body.nextRenewalPaise).toBe(499900);
    expect(new Date(body.currentPeriodEnd).toISOString()).toBe(
      addInterval(new Date(body.currentPeriodStart), 'MONTHLY').toISOString(),
    );
    await post(boss, '/subscription/subscribe', {
      planCode: 'GROWTH',
      interval: 'MONTHLY',
    }).expect(409);
  });

  it('rejects an unknown plan and a bad interval (400) and a plan change with no subscription (409)', async () => {
    const { boss } = await newAgency('Validation Agency');
    await post(boss, '/subscription/subscribe', {
      planCode: 'NOPE',
      interval: 'MONTHLY',
    }).expect(400);
    await post(boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'WEEKLY',
    }).expect(400);
    await post(boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
      agencyId: 'x',
    }).expect(400);
    await post(boss, '/subscription/change', {
      planCode: 'GROWTH',
      interval: 'MONTHLY',
    }).expect(409);
  });

  it('an upgrade applies now and starts a new period; a downgrade waits for the renewal; asking for the current plan removes it', async () => {
    const { boss } = await newAgency('Change Agency');
    await sub(boss);
    await post(boss, '/subscription/subscribe', {
      planCode: 'GROWTH',
      interval: 'MONTHLY',
    }).expect(200);

    const up = (
      await post(boss, '/subscription/change', {
        planCode: 'SCALE',
        interval: 'MONTHLY',
      }).expect(200)
    ).body as Sub;
    expect(up.plan.code).toBe('SCALE');
    expect(up.pricePaise).toBe(3999900);
    expect(up.pendingChange).toBeNull();

    const down = (
      await post(boss, '/subscription/change', {
        planCode: 'STARTER',
        interval: 'YEARLY',
      }).expect(200)
    ).body as Sub;
    expect(down.plan.code).toBe('SCALE');
    expect(down.pricePaise).toBe(3999900);
    expect(down.pendingChange?.plan.code).toBe('STARTER');
    expect(down.pendingChange?.interval).toBe('YEARLY');
    expect(down.nextRenewalPaise).toBe(4999000);
    await post(boss, '/subscription/change', {
      planCode: 'STARTER',
      interval: 'YEARLY',
    }).expect(409);

    const kept = (
      await post(boss, '/subscription/change', {
        planCode: 'SCALE',
        interval: 'MONTHLY',
      }).expect(200)
    ).body as Sub;
    expect(kept.pendingChange).toBeNull();
    await post(boss, '/subscription/change', {
      planCode: 'SCALE',
      interval: 'MONTHLY',
    }).expect(409);

    const log = await get(boss, '/subscription/changes').expect(200);
    expect(
      (log.body as { items: { action: string }[] }).items.map((i) => i.action),
    ).toEqual([
      'CHANGE_UNSCHEDULED',
      'DOWNGRADE_SCHEDULED',
      'UPGRADED',
      'SUBSCRIBED',
      'TRIAL_STARTED',
    ]);
  });

  it('cancelling a paid subscription runs to the period end; resuming withdraws it; renewal is blocked meanwhile', async () => {
    const { boss } = await newAgency('Cancel Agency');
    await sub(boss);
    await post(boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    const cancelled = (await post(boss, '/subscription/cancel').expect(200))
      .body as Sub;
    expect(cancelled.status).toBe('ACTIVE');
    expect(cancelled.cancelAtPeriodEnd).toBe(true);
    expect(cancelled.nextRenewalPaise).toBeNull();
    await post(boss, '/subscription/cancel').expect(409);
    await post(boss, '/subscription/renew').expect(409);
    const resumed = (await post(boss, '/subscription/resume').expect(200))
      .body as Sub;
    expect(resumed.cancelAtPeriodEnd).toBe(false);
    await post(boss, '/subscription/resume').expect(409);
  });

  it('cancelling a trial ends it at once, and the agency can subscribe afterwards', async () => {
    const { boss } = await newAgency('Cancel Trial Agency');
    await sub(boss);
    const res = (await post(boss, '/subscription/cancel').expect(200))
      .body as Sub;
    expect(res.status).toBe('CANCELLED');
    await post(boss, '/subscription/cancel').expect(409);
    const again = (
      await post(boss, '/subscription/subscribe', {
        planCode: 'GROWTH',
        interval: 'YEARLY',
      }).expect(200)
    ).body as Sub;
    expect(again.status).toBe('ACTIVE');
    expect(again.cancelAtPeriodEnd).toBe(false);
    expect(again.pricePaise).toBe(14999000);
  });

  it('renew now is open only in the last days of the period, extends from the old end and applies a pending change', async () => {
    const { boss } = await newAgency('Renew Agency');
    await sub(boss);
    await post(boss, '/subscription/subscribe', {
      planCode: 'SCALE',
      interval: 'YEARLY',
    }).expect(200);
    const before = await sub(boss);
    await post(boss, '/subscription/renew').expect(409);

    await post(boss, '/subscription/change', {
      planCode: 'GROWTH',
      interval: 'MONTHLY',
    }).expect(200);
    const end = new Date(before.currentPeriodEnd);
    const inWindow = addDays(end, -(SUBSCRIPTION_RENEW_WINDOW_DAYS - 1));
    const renewed = await service.renew(boss, inWindow);
    expect(renewed.plan.code).toBe('GROWTH');
    expect(renewed.interval).toBe('MONTHLY');
    expect(renewed.pricePaise).toBe(1499900);
    expect(renewed.pendingChange).toBeNull();
    expect(renewed.currentPeriodStart).toBe(end.toISOString());
    expect(renewed.currentPeriodEnd).toBe(
      addInterval(end, 'MONTHLY').toISOString(),
    );
  });

  it('the runner step expires a trial, renews a paid period, applies a pending plan and ends a cancelled one', async () => {
    const trial = await newAgency('Due Trial');
    const renews = await newAgency('Due Renew');
    const ends = await newAgency('Due End');
    for (const side of [trial, renews, ends]) await sub(side.boss);
    for (const side of [renews, ends]) {
      await post(side.boss, '/subscription/subscribe', {
        planCode: 'SCALE',
        interval: 'MONTHLY',
      }).expect(200);
    }
    await post(renews.boss, '/subscription/change', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    await post(ends.boss, '/subscription/cancel').expect(200);

    const renewsBefore = await sub(renews.boss);
    const later = addDays(new Date(renewsBefore.currentPeriodEnd), 1);
    const afterTrial = addDays(
      new Date((await sub(trial.boss)).currentPeriodEnd),
      1,
    );
    expect(afterTrial.getTime()).toBeLessThan(later.getTime());

    // Not due yet: nothing of ours changes.
    await service.processDue(new Date());
    expect((await sub(trial.boss)).status).toBe('TRIALING');
    expect((await sub(renews.boss)).plan.code).toBe('SCALE');

    await service.processDue(later);
    expect((await sub(trial.boss)).status).toBe('EXPIRED');
    const r = await sub(renews.boss);
    expect(r.status).toBe('ACTIVE');
    expect(r.plan.code).toBe('STARTER');
    expect(r.pricePaise).toBe(499900);
    expect(r.currentPeriodStart).toBe(renewsBefore.currentPeriodEnd);
    expect((await sub(ends.boss)).status).toBe('CANCELLED');

    // A second run at the same moment changes nothing more.
    const again = await service.processDue(later);
    expect(again.renewed).toBeLessThanOrEqual(1);
    expect((await sub(trial.boss)).status).toBe('EXPIRED');

    // Each step has its own row, and the system's rows have no author.
    const log = await get(renews.boss, '/subscription/changes').expect(200);
    const items = (
      log.body as {
        items: { action: string; changedByName: string | null }[];
      }
    ).items;
    expect(items[0].action).toBe('RENEWED');
    expect(items[0].changedByName).toBeNull();

    // The system's own step is in the Audit Center of its agency only (T-1521, D-890).
    const audit = async (side: typeof renews) =>
      (
        (
          await get(
            side.boss,
            '/audit-events?area=SETTINGS&pageSize=100',
          ).expect(200)
        ).body as {
          items: { action: string; actor: unknown }[];
        }
      ).items;
    const own = await audit(renews);
    const renewed = own.filter((i) => i.action === 'Subscription: renewed');
    expect(renewed).toHaveLength(1);
    expect(renewed[0].actor).toBeNull();
    expect(
      (await audit(trial)).filter((i) => i.action === 'Subscription: renewed'),
    ).toHaveLength(0);
    expect(
      (await audit(trial)).some(
        (i) => i.action === 'Subscription: trial expired',
      ),
    ).toBe(true);
  });

  it('the Owner of one agency never reads or changes the subscription of another', async () => {
    const a = await newAgency('Isolation A');
    const b = await newAgency('Isolation B');
    await post(a.boss, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    const bSub = await sub(b.boss);
    expect(bSub.status).toBe('TRIALING');
    const aSub = await sub(a.boss);
    expect(aSub.id).not.toBe(bSub.id);
    await post(b.boss, '/subscription/cancel').expect(200);
    expect((await sub(a.boss)).status).toBe('ACTIVE');
    const logA = await get(a.boss, '/subscription/changes').expect(200);
    const idsB = (
      await prisma.subscriptionChange.findMany({
        where: { subscriptionId: bSub.id },
        select: { id: true },
      })
    ).map((r) => r.id);
    const seen = (logA.body as { items: { id: string }[] }).items.map(
      (i) => i.id,
    );
    for (const id of idsB) expect(seen).not.toContain(id);

    // A row with an actor (A's Owner subscribed) is listed through the actor: A's Owner sees it, B's never does (T-1521, D-890).
    const auditActions = async (side: typeof a) =>
      (
        (
          await get(
            side.boss,
            '/audit-events?area=SETTINGS&pageSize=100',
          ).expect(200)
        ).body as { items: { action: string }[] }
      ).items.map((i) => i.action);
    expect(await auditActions(a)).toContain('Subscription: subscribed');
    expect(await auditActions(b)).not.toContain('Subscription: subscribed');
  });

  it('the first agency keeps an active subscription from the migration', async () => {
    const owner = await createDeepa('BOSS');
    cookies.set(owner.id, await sessionFor(owner));
    const res = await sub(owner);
    expect(res.status).toBe('ACTIVE');
    expect(res.plan.code).toBe('SCALE');
  });

  it('every step of a change is one audit row of the right person', async () => {
    const { boss } = await newAgency('Audit Agency');
    await sub(boss);
    await post(boss, '/subscription/subscribe', {
      planCode: 'GROWTH',
      interval: 'MONTHLY',
    }).expect(200);
    await post(boss, '/subscription/cancel').expect(200);
    const rows = await prisma.subscriptionChange.findMany({
      where: { subscription: { agencyId: boss.agencyId } },
      orderBy: { createdAt: 'asc' },
      select: { action: true, changedById: true },
    });
    expect(rows.map((r) => r.action)).toEqual([
      'TRIAL_STARTED',
      'SUBSCRIBED',
      'CANCEL_SCHEDULED',
    ]);
    for (const r of rows) expect(r.changedById).toBe(boss.id);
  });
});
