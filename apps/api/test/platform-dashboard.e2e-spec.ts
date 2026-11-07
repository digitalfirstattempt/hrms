import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

// T-820 (F-087, D-720): the platform operator's dashboard across agencies. Other specs share the database, so the
// numbers are checked as the difference one new agency makes, and the rows by the agencies this file made.
describe('Platform dashboard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let platformBoss: TestUser;
  let platformManager: TestUser;
  let otherBoss: TestUser;
  const agencyIds: string[] = [];

  const get = (user: TestUser) =>
    sessionFor(user).then((cookie) =>
      request(app.getHttpServer())
        .get('/api/v1/platform-dashboard')
        .set('Cookie', cookie),
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    platformBoss = await createDeepa('BOSS', null, { platformAdmin: true });
    platformManager = await createDeepa('MANAGER', platformBoss.id);
    const other = await prisma.agency.create({
      data: { name: 'Deepa Dashboard Agency' },
    });
    agencyIds.push(other.id);
    otherBoss = await createDeepa('BOSS', null, { agencyId: other.id });
  });

  afterAll(async () => {
    await deleteAgencySubscriptions(prisma, agencyIds);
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

  it('refuses everyone but the Owner of the platform agency', async () => {
    await get(platformManager).then((r) => expect(r.status).toBe(403));
    await get(otherBoss).then((r) => expect(r.status).toBe(403));
  });

  it('counts agencies, subscriptions, revenue and expiring plans', async () => {
    // The 403 call above made the agency's trial (T-826): clear it so the agency has no subscription to count.
    await deleteAgencySubscriptions(prisma, agencyIds);
    const before = (await get(platformBoss)).body;
    expect((await get(platformBoss)).status).toBe(200);
    expect(before.revenue.collectedPaise).toBeNull();
    expect(
      before.health.byStatus.map((s: { status: string }) => s.status),
    ).toEqual(['TRIALING', 'ACTIVE', 'CANCELLED', 'EXPIRED']);

    const plan = await prisma.subscriptionPlan.findFirstOrThrow({
      orderBy: { sortOrder: 'asc' },
    });
    const agency = agencyIds[0]!;
    const now = Date.now();
    await prisma.agencySubscription.create({
      data: {
        agencyId: agency,
        planId: plan.id,
        interval: 'YEARLY',
        status: 'ACTIVE',
        pricePaise: 1200000,
        currentPeriodStart: new Date(now - 20 * 86400000),
        currentPeriodEnd: new Date(now + 3 * 86400000),
        cancelAtPeriodEnd: true,
      },
    });

    const after = (await get(platformBoss)).body;
    expect(after.revenue.mrrPaise - before.revenue.mrrPaise).toBe(100000);
    expect(after.revenue.arrPaise - before.revenue.arrPaise).toBe(1200000);
    expect(after.revenue.payingAgencies - before.revenue.payingAgencies).toBe(
      1,
    );
    expect(after.health.cancelling - before.health.cancelling).toBe(1);
    const active = (d: typeof after) =>
      d.health.byStatus.find((s: { status: string }) => s.status === 'ACTIVE')
        .count;
    expect(active(after) - active(before)).toBe(1);
    expect(after.expiry.total - before.expiry.total).toBe(1);
    const row = after.expiry.items.find(
      (r: { agencyId: string }) => r.agencyId === agency,
    );
    // The list holds the soonest 20, so a crowded database may hide the row; the count above is the firm check.
    if (row) {
      expect(row.agencyName).toBe('Deepa Dashboard Agency');
      expect(row.cancelAtPeriodEnd).toBe(true);
    }
  });
});
