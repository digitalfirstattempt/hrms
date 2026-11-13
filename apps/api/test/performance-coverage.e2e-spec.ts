import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { LEADERBOARD_MAX_PEOPLE } from './../src/performance/performance.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  testPasswordHash,
  userIds,
} from './helpers.js';

describe('Performance: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let otherTl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const bulkIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: 'get' | 'post' | 'put',
    path: string,
    body?: object,
  ) => {
    const req = http()
      [method](`/api/v1/performance${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };
  const month = new Date().toISOString().slice(0, 7);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Performance Staffing' },
      select: { id: true },
    });
    agencyId = agency.id;
    const mk = (
      role: (typeof ROLES)[number],
      to: string | null,
      extra: object = {},
    ) => createDeepa(role, to, { agencyId, ...extra });
    boss = await mk('BOSS', null);
    manager = await mk('MANAGER', boss.id);
    tl = await mk('TL', manager.id, { name: 'Deepa Alpha Lead' });
    otherTl = await mk('TL', manager.id, { name: 'Deepa Beta Lead' });
    recruiter = await mk('RECRUITER', tl.id, { name: 'Deepa Alpha Recruiter' });
    accounts = await mk('ACCOUNTS', manager.id);
  });

  afterAll(async () => {
    await prisma.performanceRewardStatusChange.deleteMany({
      where: { reward: { recipient: { agencyId } } },
    });
    await prisma.performanceReward.deleteMany({
      where: { recipient: { agencyId } },
    });
    await prisma.notification.deleteMany({ where: { user: { agencyId } } });
    await prisma.user.deleteMany({ where: { id: { in: bulkIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('keeps the leaderboard and teams to the roles that may read them (403) and refuses unranked team leads', async () => {
    for (const who of [recruiter, accounts]) {
      expect((await call(who, 'get', '/leaderboard')).status).toBe(403);
      expect((await call(who, 'get', '/teams')).status).toBe(403);
      expect((await call(who, 'get', '/rewards/recipients')).status).toBe(403);
    }
    const tls = await call(boss, 'get', '/leaderboard?role=TL');
    expect(tls.status).toBe(403);
    expect(tls.body.message).toBe('Team leads are not ranked.');
    expect((await call(tl, 'get', '/leaderboard?role=TL')).status).toBe(403);
    expect((await call(boss, 'get', '/leaderboard?role=BOSS')).status).toBe(
      400,
    );
    expect((await call(boss, 'get', '/leaderboard?sort=luck')).status).toBe(
      400,
    );
    expect((await call(boss, 'get', '/leaderboard?month=2026-13')).status).toBe(
      400,
    );
  });

  it('ranks by joinings or score, filters by name, and reads a person with no activity as zero', async () => {
    const byScore = await call(
      boss,
      'get',
      `/leaderboard?sort=score&month=${month}&q=alpha`,
    );
    expect(byScore.status).toBe(200);
    expect(byScore.body.items.map((i: { userId: string }) => i.userId)).toEqual(
      [recruiter.id],
    );
    expect(byScore.body.items[0]).toMatchObject({
      submissions: 0,
      joinings: 0,
      score: 0,
    });
    const none = await call(boss, 'get', '/leaderboard?q=zzz-nobody');
    expect(none.body.items).toEqual([]);
    const mine = await call(recruiter, 'get', `/me?month=${month}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({
      submissions: 0,
      joinings: 0,
      submissionsTarget: 0,
      joiningsTarget: 0,
      rank: 1,
      outOf: 1,
    });
    const overview = await call(
      recruiter,
      'get',
      `/me/overview?month=${month}`,
    );
    expect(overview.status).toBe(200);
    expect((await call(tl, 'get', '/me')).status).toBe(403);
  });

  it('searches teams and reward recipients by name and keeps each inside the caller’s scope', async () => {
    const teams = await call(boss, 'get', '/teams?q=beta');
    expect(
      teams.body.items.map((t: { teamLead: { id: string } }) => t.teamLead.id),
    ).toEqual([otherTl.id]);
    const own = await call(tl, 'get', '/teams');
    expect(
      own.body.items.map((t: { teamLead: { id: string } }) => t.teamLead.id),
    ).toEqual([tl.id]);
    const recipients = await call(
      manager,
      'get',
      '/rewards/recipients?q=alpha',
    );
    expect(
      recipients.body.items.map((r: { id: string }) => r.id).sort(),
    ).toEqual([tl.id, recruiter.id].sort());
    const all = await call(manager, 'get', '/rewards/recipients');
    expect(all.body.items.map((r: { id: string }) => r.id)).not.toContain(
      manager.id,
    );
  });

  it('walks a reward through give, claim and hand over, with the one-step rules and a withdrawal that cannot repeat', async () => {
    const give = (body: object, who = manager) =>
      call(who, 'post', '/rewards', body);
    expect(
      (
        await give({
          recipientId: recruiter.id,
          month: '2999-01',
          title: 'Future',
        })
      ).status,
    ).toBe(400);
    expect(
      (await give({ recipientId: randomUUID(), month, title: 'Nobody' }))
        .status,
    ).toBe(404);
    expect(
      (await give({ recipientId: manager.id, month, title: 'Self' })).status,
    ).toBe(404);
    expect(
      (await give({ recipientId: accounts.id, month, title: 'Accounts' }))
        .status,
    ).toBe(404);
    const noGift = await give({
      recipientId: recruiter.id,
      month,
      title: 'Thanks',
    });
    expect(noGift.status, JSON.stringify(noGift.body)).toBe(201);
    const gift = await give({
      recipientId: recruiter.id,
      month,
      title: 'Voucher',
      gift: 'Gift card',
    });
    expect(gift.status).toBe(201);

    const claim = (id: string, who: TestUser) =>
      call(who, 'post', `/rewards/${id}/claim`);
    const hand = (id: string, who: TestUser) =>
      call(who, 'post', `/rewards/${id}/hand-over`);
    expect((await claim(gift.body.id, manager)).status).toBe(403);
    expect((await claim(noGift.body.id, recruiter)).status).toBe(409);
    expect((await hand(gift.body.id, manager)).status).toBe(409);
    expect((await claim(randomUUID(), recruiter)).status).toBe(404);
    const claimed = await claim(gift.body.id, recruiter);
    expect(claimed.status).toBe(200);
    expect((await claim(gift.body.id, recruiter)).status).toBe(409);
    expect((await hand(gift.body.id, boss)).status).toBe(403);
    expect((await hand(gift.body.id, manager)).status).toBe(200);
    expect(
      await prisma.performanceRewardStatusChange.count({
        where: { rewardId: gift.body.id },
      }),
    ).toBe(3);

    expect(
      (await call(manager, 'post', `/rewards/${randomUUID()}/withdraw`)).status,
    ).toBe(404);
    expect(
      (await call(boss, 'post', `/rewards/${noGift.body.id}/withdraw`)).status,
    ).toBe(200);
    expect(
      (await call(boss, 'post', `/rewards/${noGift.body.id}/withdraw`)).status,
    ).toBe(404);
    expect((await claim(noGift.body.id, recruiter)).status).toBe(404);
  });

  it('refuses a leaderboard over the people limit with a sentence, and ranks exactly the limit', async () => {
    const passwordHash = await testPasswordHash();
    const make = (count: number) =>
      prisma.user.createManyAndReturn({
        data: Array.from({ length: count }, (_, i) => ({
          agencyId,
          name: `Deepa Bulk ${i}`,
          email: `deepa+bulk${randomUUID()}@example.test`,
          passwordHash,
          role: 'RECRUITER' as const,
          reportsToId: tl.id,
        })),
        select: { id: true },
      });
    // The agency already has one recruiter: this many more passes the limit by one.
    const rows = await make(LEADERBOARD_MAX_PEOPLE);
    bulkIds.push(...rows.map((r) => r.id));
    const over = await call(boss, 'get', '/leaderboard?pageSize=5');
    expect(over.status).toBe(400);
    expect(over.body.message).toBe(
      `The leaderboard ranks up to ${LEADERBOARD_MAX_PEOPLE} people.`,
    );
    await prisma.user.deleteMany({
      where: { id: { in: rows.slice(0, 5).map((r) => r.id) } },
    });
    const ok = await call(boss, 'get', '/leaderboard?pageSize=5');
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBe(LEADERBOARD_MAX_PEOPLE - 4);
    await prisma.user.deleteMany({ where: { id: { in: bulkIds } } });
  });
});
