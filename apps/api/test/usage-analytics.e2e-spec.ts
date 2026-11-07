import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { monthKey } from './../src/usage-analytics/analytics-math.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

// T-829 (F-096, D-760 to D-764): the agency's own usage analytics and the platform operator's view of every agency.
describe('Usage analytics (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let platformBoss: TestUser;
  let platformManager: TestUser;
  let boss: TestUser;
  let manager: TestUser;
  let agencyId: string;
  const agencyIds: string[] = [];
  const candidateIds: string[] = [];

  const get = (user: TestUser, path: string) =>
    sessionFor(user).then((cookie) =>
      request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie),
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    platformBoss = await createDeepa('BOSS', null, { platformAdmin: true });
    platformManager = await createDeepa('MANAGER', platformBoss.id);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Analytics Agency' },
    });
    agencyId = agency.id;
    agencyIds.push(agencyId);
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    const candidate = await prisma.candidate.create({
      data: {
        name: 'Deepa Candidate',
        phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
        ownerId: boss.id,
        agencyId,
      },
    });
    candidateIds.push(candidate.id);
    const now = new Date();
    const thisMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const lastMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    await prisma.agencyUsage.createMany({
      data: [
        { agencyId, kind: 'AI_CALLS', periodStart: thisMonth, count: 3 },
        { agencyId, kind: 'AI_CALLS', periodStart: lastMonth, count: 2 },
        { agencyId, kind: 'API_CALLS', periodStart: lastMonth, count: 7 },
      ],
    });
  });

  afterAll(async () => {
    await prisma.agencyUsage.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it("gives the Owner the agency's own figures and nobody else's", async () => {
    const res = await get(boss, '/usage-analytics');
    expect(res.status).toBe(200);
    expect(res.body.agencyId).toBe(agencyId);
    expect(res.body.usage.seats).toBe(2);
    expect(res.body.people.seats).toBe(2);
    expect(res.body.history).toHaveLength(6);
    const thisKey = monthKey(new Date());
    const last = res.body.history[4];
    const current = res.body.history[5];
    expect(current.month).toBe(thisKey);
    expect(current.aiCalls).toBe(3);
    expect(current.apiCalls).toBe(0);
    expect(last.aiCalls).toBe(2);
    expect(last.apiCalls).toBe(7);
    const adoption = res.body.adoption;
    expect(adoption.days).toBe(30);
    expect(adoption.modulesTotal).toBe(adoption.modules.length);
    const countOf = (module: string) =>
      adoption.modules.find((m: { module: string }) => m.module === module)
        .count;
    expect(countOf('CANDIDATES')).toBe(1);
    expect(countOf('CLIENTS')).toBe(0);
    // Signing in checks the Owner in, so attendance may also be in use; nothing else is.
    const used = adoption.modules
      .filter((m: { count: number }) => m.count > 0)
      .map((m: { module: string }) => m.module)
      .filter((m: string) => m !== 'ATTENDANCE');
    expect(used).toEqual(['CANDIDATES']);
    expect(adoption.modulesInUse).toBe(
      adoption.modules.filter((m: { count: number }) => m.count > 0).length,
    );
  });

  it('gives seats and adoption by month for the last year (T-1600)', async () => {
    const now = new Date();
    const monthsAgo = (n: number, day = 10) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, day));
    await prisma.user.update({
      where: { id: boss.id },
      data: { createdAt: monthsAgo(11) },
    });
    await prisma.user.update({
      where: { id: manager.id },
      data: { createdAt: monthsAgo(5) },
    });
    const older = await prisma.candidate.create({
      data: {
        name: 'Deepa Older',
        phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
        ownerId: boss.id,
        agencyId,
        createdAt: monthsAgo(3),
      },
    });
    candidateIds.push(older.id);
    const res = await get(boss, '/usage-analytics');
    expect(res.status).toBe(200);
    const trends = res.body.trends;
    expect(trends).toHaveLength(12);
    expect(trends[11].month).toBe(monthKey(now));
    expect(trends[0].month).toBe(monthKey(monthsAgo(11, 1)));
    expect(trends[0].seats).toBe(1);
    expect(trends[5].seats).toBe(1);
    expect(trends[6].seats).toBe(2);
    expect(trends[11].seats).toBe(res.body.usage.seats);
    const candidates = (i: number) =>
      trends[i].modules.find(
        (m: { module: string }) => m.module === 'CANDIDATES',
      ).count;
    expect(candidates(8)).toBe(1);
    expect(candidates(7)).toBe(0);
    expect(candidates(11)).toBe(1);
    expect(trends[8].modulesInUse).toBe(1);
  });

  it('counts people seen in the window as active', async () => {
    await get(boss, '/usage-analytics');
    const res = await get(boss, '/usage-analytics');
    expect(res.body.people.activeInWindow).toBeGreaterThanOrEqual(1);
    expect(res.body.people.activeInWindow).toBeLessThanOrEqual(2);
  });

  it('refuses every role but the Owner on the agency route', async () => {
    await get(manager, '/usage-analytics').then((r) =>
      expect(r.status).toBe(403),
    );
  });

  it('shows the platform operator every customer agency, paged', async () => {
    const res = await get(platformBoss, '/platform/usage?q=Deepa%20Analytics');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    const row = res.body.items[0];
    expect(row.agencyId).toBe(agencyId);
    expect(row.usage.seats).toBe(2);
    expect(row.usage.aiCalls).toBe(3);
    const all = await get(platformBoss, '/platform/usage?pageSize=100');
    const ids = all.body.items.map((r: { agencyId: string }) => r.agencyId);
    expect(ids).not.toContain(platformBoss.agencyId);
  });

  it('drills down into one agency for the operator, 404 for an unknown one', async () => {
    const res = await get(platformBoss, `/platform/usage/${agencyId}`);
    expect(res.status).toBe(200);
    expect(res.body.agencyName).toBe('Deepa Analytics Agency');
    expect(res.body.history[5].aiCalls).toBe(3);
    await get(platformBoss, `/platform/usage/${randomUUID()}`).then((r) =>
      expect(r.status).toBe(404),
    );
  });

  it('refuses the platform views to anyone but the platform Owner', async () => {
    await get(boss, '/platform/usage').then((r) => expect(r.status).toBe(403));
    await get(boss, `/platform/usage/${agencyId}`).then((r) =>
      expect(r.status).toBe(403),
    );
    await get(platformManager, '/platform/usage').then((r) =>
      expect(r.status).toBe(403),
    );
  });

  it('rejects a bad agency id', async () => {
    await get(platformBoss, '/platform/usage/not-a-uuid').then((r) =>
      expect(r.status).toBe(400),
    );
  });
});
