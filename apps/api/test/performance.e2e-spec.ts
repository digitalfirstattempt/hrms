import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthLabel,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  LeaderboardPage,
  MyPerformanceResponse,
  RewardPage,
  RewardResponse,
  TargetResponse,
} from './../src/performance/dto/performance.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Performance (T-405, D-055): targets, leaderboard and rewards. Every person carries this run's
 * id in their name. The acceptance check: each leaderboard number equals a direct count of the
 * recruiter's submissions (and of their joinings: a live submission at Joined whose joining date is
 * in the month, T-432, D-095) in the month, and the
 * data scope of each role holds for targets, the leaderboard and rewards.
 */
const TL_SETTING = 'performance.teamLeadTargets';

describe('Performance (e2e, T-405)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;

  const now = new Date();
  const thisMonth = indiaDay(now).slice(0, 7);
  const monthStart = monthStartOf(indiaDay(now));
  const lastMonthDay = addDays(monthStart, -3);
  const lastMonth = lastMonthDay.slice(0, 7);
  const nextMonth = nextMonthStartOf(monthStart).slice(0, 7);
  const lastMonthInstant = new Date(
    indiaDayStart(monthStart).getTime() - 3 * 86_400_000,
  );

  /** A Deepa whose name carries this run's tag, so a search finds only this file's people. */
  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function get(user: TestUser, path: string, query = {}) {
    return request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));
  }

  async function send(
    method: 'post' | 'put',
    user: TestUser,
    path: string,
    body: object = {},
  ) {
    return request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  const leaderboard = async (
    user: TestUser,
    query: Record<string, string | number> = {},
  ) => {
    const res = await get(user, '/performance/leaderboard', {
      pageSize: 100,
      ...query,
    });
    expect(res.status).toBe(200);
    return res.body as LeaderboardPage;
  };
  const rowOf = (page: LeaderboardPage, user: TestUser) =>
    page.items.find((r) => r.userId === user.id);

  async function submit(
    owner: TestUser,
    options: {
      stage?: 'INTERESTED' | 'JOINED' | 'DROPPED' | 'SELECTED';
      createdAt?: Date;
      joinedAt?: Date;
      archived?: 'submission' | 'candidate';
    } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
        archivedAt: options.archived === 'candidate' ? now : null,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.stage ?? 'INTERESTED',
        createdAt: options.createdAt ?? now,
        archivedAt: options.archived === 'submission' ? now : null,
        // A move to Joined in the stage log and a joining dated that day. Only the joining date
        // and the stage now count (T-432, D-095); the log row is there to show it is ignored.
        ...(options.joinedAt && {
          stageChanges: {
            create: {
              toStage: 'JOINED',
              changedById: fx.manager.id,
              createdAt: options.joinedAt,
            },
          },
          joining: {
            create: {
              joiningDate: toDbDate(indiaDay(options.joinedAt)),
              createdById: fx.manager.id,
            },
          },
        }),
      },
      select: { id: true },
    });
  }

  /** The leaderboard's two numbers, counted straight from the tables with no shared code. */
  async function directCounts(user: TestUser, month: string) {
    const gte = indiaDayStart(`${month}-01`);
    const lt = indiaDayStart(nextMonthStartOf(`${month}-01`));
    const live = {
      ownerId: user.id,
      archivedAt: null,
      candidate: { archivedAt: null },
      requirement: { archivedAt: null },
    };
    return {
      submissions: await prisma.submission.count({
        where: { ...live, createdAt: { gte, lt } },
      }),
      joinings: await prisma.submission.count({
        where: {
          ...live,
          stage: 'JOINED',
          joining: {
            joiningDate: {
              gte: toDbDate(`${month}-01`),
              lt: toDbDate(nextMonthStartOf(`${month}-01`)),
            },
          },
        },
      }),
    };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /**
   * Owner → Manager → TL → Ann, Bea (recruiters); Manager → otherTl → Cara; otherManager →
   * thirdTl → Dina (outside the Manager's chain); Accounts under the Manager.
   */
  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager', boss.id);
    const otherManager = await person('MANAGER', 'other manager', boss.id);
    const tl = await person('TL', 'tl', manager.id);
    const otherTl = await person('TL', 'other tl', manager.id);
    const thirdTl = await person('TL', 'third tl', otherManager.id);
    const ann = await person('RECRUITER', 'ann', tl.id);
    const bea = await person('RECRUITER', 'bea', tl.id);
    const cara = await person('RECRUITER', 'cara', otherTl.id);
    const dina = await person('RECRUITER', 'dina', thirdTl.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      thirdTl,
      ann,
      bea,
      cara,
      dina,
      accounts,
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();

    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: fx.manager.id,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} Telecaller`,
        openings: 10,
        createdById: fx.manager.id,
      },
      select: { id: true },
    });
    requirementId = requirement.id;

    // Ann, this month: three that count (one dropped, one joined, one new), one archived, one
    // whose candidate is archived. Last month: one submission, and one that joined then.
    await submit(fx.ann, { stage: 'JOINED', joinedAt: now });
    await submit(fx.ann, { stage: 'DROPPED' });
    await submit(fx.ann);
    await submit(fx.ann, { archived: 'submission' });
    await submit(fx.ann, { archived: 'candidate' });
    await submit(fx.ann, { createdAt: lastMonthInstant });
    await submit(fx.ann, {
      stage: 'JOINED',
      createdAt: lastMonthInstant,
      joinedAt: lastMonthInstant,
    });
    // Bea: one new submission, one that joined once but is not at Joined any more.
    await submit(fx.bea);
    await submit(fx.bea, { stage: 'SELECTED', joinedAt: now });
    // Cara: two joined this month. Dina: one new submission.
    await submit(fx.cara, { stage: 'JOINED', joinedAt: now });
    await submit(fx.cara, { stage: 'JOINED', joinedAt: now });
    await submit(fx.dina);
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { id: requirementId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    await prisma.performanceRewardStatusChange.deleteMany({
      where: { reward: { recipientId: { in: userIds } } },
    });
    await prisma.performanceReward.deleteMany({
      where: { recipientId: { in: userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.performanceTarget.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: TL_SETTING, changedById: { in: userIds } },
    });
    await prisma.appSetting.deleteMany({
      where: { key: TL_SETTING, updatedById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('access', () => {
    it('needs a session', async () => {
      for (const path of [
        '/performance/leaderboard',
        '/performance/me',
        '/performance/rewards',
      ]) {
        await request(app.getHttpServer()).get(`/api/v1${path}`).expect(401);
      }
    });

    it('opens the leaderboard to the Owner, Managers and Team Leads only', async () => {
      const allowed: Role[] = ['BOSS', 'MANAGER', 'TL'];
      const byRole: Record<Role, TestUser> = {
        BOSS: fx.boss,
        MANAGER: fx.manager,
        TL: fx.tl,
        RECRUITER: fx.ann,
        ACCOUNTS: fx.accounts,
      };
      for (const role of ROLES) {
        const res = await get(byRole[role], '/performance/leaderboard');
        expect(res.status, role).toBe(allowed.includes(role) ? 200 : 403);
      }
    });

    it('opens "me" to recruiters only', async () => {
      expect((await get(fx.ann, '/performance/me')).status).toBe(200);
      for (const user of [fx.boss, fx.manager, fx.tl, fx.accounts]) {
        const res = await get(user, '/performance/me');
        expect(res.status, user.role).toBe(403);
      }
    });
  });

  describe('leaderboard', () => {
    it('equals a direct count of submissions and joinings, for every recruiter', async () => {
      const page = await leaderboard(fx.boss, { q: run });
      expect(page.month).toBe(thisMonth);
      for (const recruiter of [fx.ann, fx.bea, fx.cara, fx.dina]) {
        const row = rowOf(page, recruiter);
        expect(row, recruiter.id).toBeDefined();
        const direct = await directCounts(recruiter, thisMonth);
        expect({
          submissions: row!.submissions,
          joinings: row!.joinings,
        }).toEqual(direct);
      }
      // And what those counts are, so a bug in both would still show.
      expect(rowOf(page, fx.ann)).toMatchObject({
        submissions: 3,
        joinings: 1,
      });
      expect(rowOf(page, fx.bea)).toMatchObject({
        submissions: 2,
        joinings: 0,
      });
      expect(rowOf(page, fx.cara)).toMatchObject({
        submissions: 2,
        joinings: 2,
      });
      expect(rowOf(page, fx.dina)).toMatchObject({
        submissions: 1,
        joinings: 0,
      });
    });

    it('counts a past month from the dates, not from today', async () => {
      const page = await leaderboard(fx.boss, { q: run, month: lastMonth });
      expect(page.month).toBe(lastMonth);
      expect(rowOf(page, fx.ann)).toMatchObject({
        submissions: 2,
        joinings: 1,
      });
      for (const recruiter of [fx.ann, fx.bea, fx.cara, fx.dina]) {
        const row = rowOf(page, recruiter)!;
        expect({
          submissions: row.submissions,
          joinings: row.joinings,
        }).toEqual(await directCounts(recruiter, lastMonth));
      }
      expect(rowOf(page, fx.cara)).toMatchObject({
        submissions: 0,
        joinings: 0,
      });
    });

    it('shows only the recruiters in the caller scope', async () => {
      const names = async (user: TestUser) =>
        (await leaderboard(user, { q: run })).items.map((r) => r.userId).sort();
      expect(await names(fx.boss)).toEqual(
        [fx.ann.id, fx.bea.id, fx.cara.id, fx.dina.id].sort(),
      );
      expect(await names(fx.manager)).toEqual(
        [fx.ann.id, fx.bea.id, fx.cara.id].sort(),
      );
      expect(await names(fx.otherManager)).toEqual([fx.dina.id]);
      expect(await names(fx.tl)).toEqual([fx.ann.id, fx.bea.id].sort());
      expect(await names(fx.otherTl)).toEqual([fx.cara.id]);
      expect(await names(fx.thirdTl)).toEqual([fx.dina.id]);
    });

    it('ranks by joinings, then submissions, and keeps ranks when filtered or paged', async () => {
      const page = await leaderboard(fx.manager);
      expect(page.items.map((r) => [r.userId, r.rank])).toEqual([
        [fx.cara.id, 1],
        [fx.ann.id, 2],
        [fx.bea.id, 3],
      ]);
      expect(page.total).toBe(3);

      const filtered = await leaderboard(fx.manager, { q: 'bea' });
      expect(filtered.total).toBe(1);
      expect(filtered.items[0]).toMatchObject({ userId: fx.bea.id, rank: 3 });

      const second = await leaderboard(fx.manager, { pageSize: 1, page: 2 });
      expect(second.total).toBe(3);
      expect(second.items.map((r) => [r.userId, r.rank])).toEqual([
        [fx.ann.id, 2],
      ]);
    });

    it('gives a recruiter with no activity a row of zeros', async () => {
      const quiet = await person('RECRUITER', 'quiet', fx.tl.id);
      const row = rowOf(await leaderboard(fx.tl), quiet);
      expect(row).toMatchObject({
        submissions: 0,
        joinings: 0,
        submissionsTarget: 0,
        joiningsTarget: 0,
      });
    });

    it('leaves out archived recruiters and Team Leads', async () => {
      const gone = await person('RECRUITER', 'gone', fx.tl.id);
      await prisma.user.update({
        where: { id: gone.id },
        data: { archivedAt: new Date() },
      });
      const page = await leaderboard(fx.tl);
      expect(rowOf(page, gone)).toBeUndefined();
      expect(rowOf(page, fx.tl)).toBeUndefined();
    });

    it('rejects a bad month or page size', async () => {
      expect(
        (
          await get(fx.manager, '/performance/leaderboard', {
            month: '2026-13',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await get(fx.manager, '/performance/leaderboard', {
            month: '2026-10-01',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await get(fx.manager, '/performance/leaderboard', {
            pageSize: 5000,
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('my performance', () => {
    it('gives a recruiter their own numbers and rank among their team lead’s recruiters', async () => {
      const res = await get(fx.ann, '/performance/me');
      expect(res.status).toBe(200);
      const body = res.body as MyPerformanceResponse;
      expect(body).toMatchObject({
        month: thisMonth,
        ...(await directCounts(fx.ann, thisMonth)),
        rank: 1,
        outOf: 3, // Ann, Bea and the quiet recruiter a test above added under the same TL
      });
      expect(Object.keys(body).sort()).toEqual(
        [
          'badges',
          'dailyJoiningsTarget',
          'dailySubmissionsTarget',
          'interviews',
          'joinings',
          'joiningsTarget',
          'month',
          'outOf',
          'points',
          'rank',
          'score',
          'selections',
          'submissions',
          'submissionsTarget',
          'todayJoinings',
          'todaySubmissions',
        ].sort(),
      );
      const bea = (await get(fx.bea, '/performance/me'))
        .body as MyPerformanceResponse;
      // Bea has submissions and no joinings; the quiet recruiter has neither.
      expect(bea).toMatchObject({ rank: 2, outOf: 3 });
    });

    it('ranks a recruiter alone when they report to no one', async () => {
      const lone = await person('RECRUITER', 'lone');
      const body = (await get(lone, '/performance/me'))
        .body as MyPerformanceResponse;
      expect(body).toMatchObject({ submissions: 0, rank: 1, outOf: 1 });
    });

    it('takes the month from the query', async () => {
      const body = (await get(fx.ann, '/performance/me', { month: lastMonth }))
        .body as MyPerformanceResponse;
      expect(body).toMatchObject({
        month: lastMonth,
        submissions: 2,
        joinings: 1,
      });
      expect(
        (await get(fx.ann, '/performance/me', { month: 'last' })).status,
      ).toBe(400);
    });
  });

  describe('targets', () => {
    const set = (
      user: TestUser,
      recruiter: TestUser,
      extra: Record<string, unknown> = {},
    ) =>
      send('put', user, '/performance/targets', {
        userId: recruiter.id,
        month: thisMonth,
        submissionsTarget: 40,
        joiningsTarget: 4,
        ...extra,
      });

    it('lets the Owner, a Manager in the chain and the recruiter’s own TL set it', async () => {
      const byBoss = await set(fx.boss, fx.ann);
      expect(byBoss.status).toBe(200);
      expect(byBoss.body as TargetResponse).toMatchObject({
        userId: fx.ann.id,
        month: thisMonth,
        submissionsTarget: 40,
        joiningsTarget: 4,
        setBy: { id: fx.boss.id },
      });
      const byManager = await set(fx.manager, fx.ann, {
        submissionsTarget: 50,
      });
      expect(byManager.status).toBe(200);
      expect((byManager.body as TargetResponse).setBy.id).toBe(fx.manager.id);
      const byTl = await set(fx.tl, fx.ann, {
        submissionsTarget: 60,
        joiningsTarget: 6,
      });
      expect(byTl.status).toBe(200);
      expect((byTl.body as TargetResponse).setBy.id).toBe(fx.tl.id);

      // One row, replaced each time.
      const rows = await prisma.performanceTarget.findMany({
        where: { userId: fx.ann.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        submissionsTarget: 60,
        joiningsTarget: 6,
        setById: fx.tl.id,
      });
    });

    it('shows the target on the leaderboard and on "me"', async () => {
      const row = rowOf(await leaderboard(fx.manager), fx.ann)!;
      expect(row).toMatchObject({ submissionsTarget: 60, joiningsTarget: 6 });
      const body = (await get(fx.ann, '/performance/me'))
        .body as MyPerformanceResponse;
      expect(body).toMatchObject({ submissionsTarget: 60, joiningsTarget: 6 });
      // Another month has none.
      const next = (await get(fx.ann, '/performance/me', { month: nextMonth }))
        .body as MyPerformanceResponse;
      expect(next).toMatchObject({ submissionsTarget: 0, joiningsTarget: 0 });
    });

    it('treats 0 as no target and accepts a later month', async () => {
      const res = await set(fx.tl, fx.bea, {
        month: nextMonth,
        submissionsTarget: 0,
        joiningsTarget: 3,
      });
      expect(res.status).toBe(200);
      expect(res.body as TargetResponse).toMatchObject({
        month: nextMonth,
        submissionsTarget: 0,
        joiningsTarget: 3,
      });
    });

    it('is 404 for a recruiter outside the caller’s scope, or someone who is not a recruiter', async () => {
      expect((await set(fx.tl, fx.cara)).status).toBe(404);
      expect((await set(fx.otherTl, fx.ann)).status).toBe(404);
      expect((await set(fx.manager, fx.dina)).status).toBe(404);
      expect((await set(fx.otherManager, fx.ann)).status).toBe(404);
      expect((await set(fx.manager, fx.tl)).status).toBe(404);
      expect((await set(fx.manager, fx.manager)).status).toBe(404);
      const unknown = await send('put', fx.boss, '/performance/targets', {
        userId: randomUUID(),
        month: thisMonth,
        submissionsTarget: 1,
        joiningsTarget: 1,
      });
      expect(unknown.status).toBe(404);
    });

    it('is 404 for an archived recruiter', async () => {
      const gone = await person('RECRUITER', 'gone target', fx.tl.id);
      await prisma.user.update({
        where: { id: gone.id },
        data: { archivedAt: new Date() },
      });
      expect((await set(fx.boss, gone)).status).toBe(404);
    });

    it('is 403 for a recruiter and for Accounts', async () => {
      expect((await set(fx.ann, fx.ann)).status).toBe(403);
      expect((await set(fx.bea, fx.ann)).status).toBe(403);
      expect((await set(fx.accounts, fx.ann)).status).toBe(403);
    });

    it('refuses a past month and bad numbers with 400', async () => {
      const past = await set(fx.boss, fx.ann, { month: lastMonth });
      expect(past.status).toBe(400);
      expect(JSON.stringify(past.body)).toContain('this month or a later one');
      for (const bad of [
        { submissionsTarget: -1 },
        { joiningsTarget: 10_001 },
        { submissionsTarget: 1.5 },
        { joiningsTarget: 'many' },
        { month: '2026-13' },
        { userId: 'not-a-uuid' },
        { extra: true },
      ]) {
        const res = await set(fx.boss, fx.ann, bad);
        expect(res.status, JSON.stringify(bad)).toBe(400);
      }
      const missing = await send('put', fx.boss, '/performance/targets', {
        userId: fx.ann.id,
        month: thisMonth,
      });
      expect(missing.status).toBe(400);
    });

    it('needs X-Requested-With', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/performance/targets')
        .set('Cookie', await sessionFor(fx.boss))
        .send({
          userId: fx.ann.id,
          month: thisMonth,
          submissionsTarget: 1,
          joiningsTarget: 1,
        })
        .expect(403);
    });
  });

  describe('rewards', () => {
    const grant = (
      user: TestUser,
      recipient: TestUser,
      extra: Record<string, unknown> = {},
    ) =>
      send('post', user, '/performance/rewards', {
        recipientId: recipient.id,
        month: thisMonth,
        title: 'Top recruiter',
        note: 'Best month so far.',
        ...extra,
      });

    const rewards = async (
      user: TestUser,
      query: Record<string, string | number> = {},
    ) => {
      const res = await get(user, '/performance/rewards', {
        q: 'Deepa-reward',
        pageSize: 100,
        ...query,
      });
      expect(res.status).toBe(200);
      return res.body as RewardPage;
    };

    let annReward: RewardResponse;
    let beaReward: RewardResponse;
    let dinaReward: RewardResponse;
    let tlReward: RewardResponse;

    it('lets the Owner and a Manager give a reward inside their scope', async () => {
      const byManager = await grant(fx.manager, fx.ann, {
        title: 'Deepa-reward fastest joiner',
      });
      expect(byManager.status).toBe(201);
      annReward = byManager.body as RewardResponse;
      expect(annReward).toMatchObject({
        month: thisMonth,
        title: 'Deepa-reward fastest joiner',
        note: 'Best month so far.',
        recipient: { id: fx.ann.id, role: 'RECRUITER' },
        grantedBy: { id: fx.manager.id },
      });
      const byBoss = await grant(fx.boss, fx.bea, {
        title: 'Deepa-reward steady hands',
        month: lastMonth,
        note: '',
      });
      expect(byBoss.status).toBe(201);
      beaReward = byBoss.body as RewardResponse;
      expect(beaReward).toMatchObject({ month: lastMonth, note: null });
      // The Owner may reward anyone, including a TL in another Manager's chain.
      dinaReward = (
        await grant(fx.boss, fx.dina, { title: 'Deepa-reward newcomer' })
      ).body as RewardResponse;
      tlReward = (
        await grant(fx.manager, fx.tl, { title: 'Deepa-reward best team' })
      ).body as RewardResponse;
      expect(tlReward.recipient.role).toBe('TL');
      expect(dinaReward.recipient.id).toBe(fx.dina.id);
    });

    it('is 404 outside the giver’s scope, for themselves, or for a role that cannot be rewarded', async () => {
      expect((await grant(fx.manager, fx.dina)).status).toBe(404);
      expect((await grant(fx.otherManager, fx.ann)).status).toBe(404);
      expect((await grant(fx.manager, fx.manager)).status).toBe(404);
      expect((await grant(fx.manager, fx.otherManager)).status).toBe(404);
      expect((await grant(fx.boss, fx.boss)).status).toBe(404);
      expect((await grant(fx.boss, fx.manager)).status).toBe(404);
      expect((await grant(fx.boss, fx.accounts)).status).toBe(404);
      const gone = await person('RECRUITER', 'gone reward', fx.tl.id);
      await prisma.user.update({
        where: { id: gone.id },
        data: { archivedAt: new Date() },
      });
      expect((await grant(fx.boss, gone)).status).toBe(404);
    });

    it('is 403 for a TL, a recruiter and Accounts', async () => {
      expect((await grant(fx.tl, fx.ann)).status).toBe(403);
      expect((await grant(fx.ann, fx.bea)).status).toBe(403);
      expect((await grant(fx.accounts, fx.ann)).status).toBe(403);
    });

    it('lists who each giver may reward, and refuses other roles', async () => {
      const recipients = async (user: TestUser, q = run) => {
        const res = await get(user, '/performance/rewards/recipients', {
          q,
          pageSize: 100,
        });
        expect(res.status).toBe(200);
        return (res.body as { items: { id: string; role: Role }[] }).items;
      };
      const ids = async (user: TestUser) =>
        (await recipients(user)).map((p) => p.id).sort();
      // Team leads and recruiters in scope (earlier tests added a few more), never the giver, a
      // Manager or Accounts, and nobody outside the chain.
      const mine = await ids(fx.manager);
      for (const user of [fx.tl, fx.otherTl, fx.ann, fx.bea, fx.cara]) {
        expect(mine).toContain(user.id);
      }
      for (const user of [
        fx.dina,
        fx.thirdTl,
        fx.manager,
        fx.otherManager,
        fx.accounts,
        fx.boss,
      ]) {
        expect(mine).not.toContain(user.id);
      }
      expect(await ids(fx.otherManager)).toEqual(
        [fx.thirdTl.id, fx.dina.id].sort(),
      );
      const owner = await ids(fx.boss);
      expect(owner).toContain(fx.dina.id);
      expect(owner).not.toContain(fx.manager.id);
      expect(owner).not.toContain(fx.accounts.id);
      expect(owner).not.toContain(fx.boss.id);
      expect(
        (await recipients(fx.manager, `${run} ann`)).map((p) => p.id),
      ).toEqual([fx.ann.id]);
      for (const user of [fx.tl, fx.ann, fx.accounts]) {
        const res = await get(user, '/performance/rewards/recipients');
        expect(res.status, user.role).toBe(403);
      }
    });

    it('refuses a future month and bad fields with 400', async () => {
      expect((await grant(fx.boss, fx.ann, { month: nextMonth })).status).toBe(
        400,
      );
      for (const bad of [
        { title: '   ' },
        { title: 'x'.repeat(81) },
        { note: 'x'.repeat(501) },
        { month: '2026-1' },
        { recipientId: 'nobody' },
        { owner: 'me' },
      ]) {
        const res = await grant(fx.boss, fx.ann, bad);
        expect(res.status, JSON.stringify(bad)).toBe(400);
      }
    });

    it('shows each role only the rewards in its read scope', async () => {
      const ids = async (user: TestUser) =>
        (await rewards(user)).items.map((r) => r.id).sort();
      const all = [annReward.id, beaReward.id, dinaReward.id, tlReward.id];
      expect(await ids(fx.boss)).toEqual([...all].sort());
      // The Manager sees their chain, not the Owner's reward to Dina.
      expect(await ids(fx.manager)).toEqual(
        [annReward.id, beaReward.id, tlReward.id].sort(),
      );
      expect(await ids(fx.otherManager)).toEqual([dinaReward.id]);
      // A TL sees their team (and themselves).
      expect(await ids(fx.tl)).toEqual(
        [annReward.id, beaReward.id, tlReward.id].sort(),
      );
      expect(await ids(fx.otherTl)).toEqual([]);
      // A recruiter reads only their own.
      expect(await ids(fx.ann)).toEqual([annReward.id]);
      expect(await ids(fx.bea)).toEqual([beaReward.id]);
      expect(await ids(fx.cara)).toEqual([]);
      expect((await get(fx.accounts, '/performance/rewards')).status).toBe(403);
    });

    it('filters by month and recipient, and pages on the server', async () => {
      const thisOnly = await rewards(fx.manager, { month: thisMonth });
      expect(thisOnly.items.map((r) => r.id).sort()).toEqual(
        [annReward.id, tlReward.id].sort(),
      );
      const last = await rewards(fx.manager, { month: lastMonth });
      expect(last.items.map((r) => r.id)).toEqual([beaReward.id]);
      const forAnn = await rewards(fx.manager, { recipientId: fx.ann.id });
      expect(forAnn.items.map((r) => r.id)).toEqual([annReward.id]);
      const paged = await rewards(fx.manager, { pageSize: 2, page: 2 });
      expect(paged.total).toBe(3);
      expect(paged.items).toHaveLength(1);
      // Newest month first.
      expect((await rewards(fx.manager)).items.at(-1)!.id).toBe(beaReward.id);
      expect(
        (
          await get(fx.manager, '/performance/rewards', {
            month: 'soon',
          })
        ).status,
      ).toBe(400);
    });

    it('lets a Manager withdraw only a reward they gave, and the Owner any', async () => {
      const withdraw = (user: TestUser, id: string) =>
        send('post', user, `/performance/rewards/${id}/withdraw`);
      // Not the Manager's: the Owner gave it.
      expect((await withdraw(fx.manager, beaReward.id)).status).toBe(404);
      // Another Manager, outside the scope.
      expect((await withdraw(fx.otherManager, annReward.id)).status).toBe(404);
      expect((await withdraw(fx.tl, annReward.id)).status).toBe(403);
      expect((await withdraw(fx.ann, annReward.id)).status).toBe(403);
      expect((await withdraw(fx.accounts, annReward.id)).status).toBe(403);
      const badId = await send(
        'post',
        fx.boss,
        '/performance/rewards/not-a-uuid/withdraw',
      );
      expect(badId.status).toBe(400);

      const own = await withdraw(fx.manager, annReward.id);
      expect(own.status).toBe(200);
      expect(own.body as RewardResponse).toMatchObject({ id: annReward.id });
      expect((await withdraw(fx.boss, beaReward.id)).status).toBe(200);
      // Gone from every list, and a second withdrawal finds nothing.
      expect((await withdraw(fx.boss, annReward.id)).status).toBe(404);
      expect((await rewards(fx.ann)).items).toEqual([]);
      expect((await rewards(fx.boss)).items.map((r) => r.id).sort()).toEqual(
        [dinaReward.id, tlReward.id].sort(),
      );
      const row = await prisma.performanceReward.findUniqueOrThrow({
        where: { id: annReward.id },
      });
      expect(row.archivedAt).not.toBeNull();
    });

    it('tells the recipient they were given a reward, never the giver (T-430)', async () => {
      const notices = async (user: TestUser) => {
        const res = await get(user, '/notifications', { pageSize: 100 });
        expect(res.status).toBe(200);
        return (res.body as { items: { kind: string; message: string }[] })
          .items;
      };
      const kinds = async (user: TestUser) =>
        (await notices(user)).map((n) => n.kind);
      const eve = await person('RECRUITER', 'eve', fx.tl.id);
      const outsider = await person('RECRUITER', 'outsider', fx.thirdTl.id);

      const res = await grant(fx.manager, eve, {
        title: 'Star of the month',
        month: lastMonth,
      });
      expect(res.status).toBe(201);
      const [notice] = await notices(eve);
      expect(notice).toMatchObject({
        kind: 'REWARD_GIVEN',
        message: `Deepa ${run} manager gave you a reward for ${monthLabel(lastMonth)}: Star of the month`,
        taskId: null,
        meetingId: null,
        month: lastMonth,
      });
      expect(await kinds(eve)).toEqual(['REWARD_GIVEN']);
      expect(await kinds(fx.manager)).not.toContain('REWARD_GIVEN');

      // The Owner's gift notifies the recipient too, not the Owner.
      expect((await grant(fx.boss, eve)).status).toBe(201);
      expect(await kinds(eve)).toEqual(['REWARD_GIVEN', 'REWARD_GIVEN']);
      expect(await kinds(fx.boss)).not.toContain('REWARD_GIVEN');

      // A refused grant writes nothing: outside the scope (404), a future month (400).
      expect((await grant(fx.manager, outsider)).status).toBe(404);
      expect(
        (await grant(fx.boss, outsider, { month: nextMonth })).status,
      ).toBe(400);
      expect(await kinds(outsider)).toEqual([]);
    });
  });

  /**
   * Team leads behind the Owner's setting (T-431, D-074). Last in the file: it flips the one
   * global setting on and back off, and the "off" cases above must not see it on.
   */
  describe('team leads (setting performance.teamLeadTargets)', () => {
    const setTl = (user: TestUser, on: boolean) =>
      send('put', user, `/settings/app/${TL_SETTING}`, { value: on });
    const changeCount = () =>
      prisma.appSettingChange.count({
        where: { settingKey: TL_SETTING, changedById: fx.boss.id },
      });
    const target = (user: TestUser, tl: TestUser, extra = {}) =>
      send('put', user, '/performance/targets', {
        userId: tl.id,
        month: thisMonth,
        submissionsTarget: 30,
        joiningsTarget: 3,
        ...extra,
      });

    afterAll(async () => {
      await setTl(fx.boss, false);
    });

    it('changes nothing while the setting is off', async () => {
      const page = await leaderboard(fx.boss, { q: run });
      expect(page.teamLeadsRanked).toBe(false);
      expect((await get(fx.tl, '/performance/me')).status).toBe(403);
      for (const user of [fx.boss, fx.manager]) {
        expect(
          (await get(user, '/performance/leaderboard', { role: 'TL' })).status,
        ).toBe(403);
      }
      expect((await target(fx.boss, fx.tl)).status).toBe(404);
      expect((await target(fx.manager, fx.tl)).status).toBe(404);
    });

    it('is one audit row per real flip', async () => {
      expect(await changeCount()).toBe(0);
      expect((await setTl(fx.boss, true)).status).toBe(200);
      expect(await changeCount()).toBe(1);
      expect((await setTl(fx.boss, true)).status).toBe(200);
      expect(await changeCount()).toBe(1);
      const row = await prisma.appSettingChange.findFirstOrThrow({
        where: { settingKey: TL_SETTING, changedById: fx.boss.id },
      });
      expect(row).toMatchObject({ fromValue: false, toValue: true });
    });

    it('gives a team lead their own month and rank among their manager’s team leads', async () => {
      await submit(fx.tl);
      await submit(fx.tl, { stage: 'JOINED', joinedAt: now });
      await submit(fx.otherTl);
      const res = await get(fx.tl, '/performance/me');
      expect(res.status).toBe(200);
      expect(res.body as MyPerformanceResponse).toMatchObject({
        month: thisMonth,
        ...(await directCounts(fx.tl, thisMonth)),
        submissions: 2,
        joinings: 1,
        rank: 1,
        outOf: 2, // the TL and otherTl; thirdTl reports to another Manager
      });
      expect((await get(fx.otherTl, '/performance/me')).body).toMatchObject({
        rank: 2,
        outOf: 2,
      });
      // Recruiters' own view is unchanged, and the others still have none.
      expect((await get(fx.ann, '/performance/me')).body).toMatchObject({
        outOf: await prisma.user.count({
          where: { role: 'RECRUITER', archivedAt: null, reportsToId: fx.tl.id },
        }),
      });
      for (const user of [fx.boss, fx.manager, fx.accounts]) {
        expect((await get(user, '/performance/me')).status).toBe(403);
      }
    });

    it('ranks team leads in their own list by scope, and leaves the recruiter ranking alone', async () => {
      const page = (user: TestUser) =>
        get(user, '/performance/leaderboard', {
          role: 'TL',
          q: run,
          pageSize: 100,
        });
      const byBoss = (await page(fx.boss)).body as LeaderboardPage;
      expect(byBoss.teamLeadsRanked).toBe(true);
      expect(byBoss.items.map((r) => r.userId).sort()).toEqual(
        [fx.tl.id, fx.otherTl.id, fx.thirdTl.id].sort(),
      );
      expect(rowOf(byBoss, fx.tl)).toMatchObject({
        rank: 1,
        submissions: 2,
        joinings: 1,
      });
      const byManager = (await page(fx.manager)).body as LeaderboardPage;
      expect(byManager.items.map((r) => r.userId).sort()).toEqual(
        [fx.tl.id, fx.otherTl.id].sort(),
      );
      // A TL reads their own month, not a list; a recruiter and Accounts get nothing.
      for (const user of [fx.tl, fx.ann, fx.accounts]) {
        expect((await page(user)).status, user.role).toBe(403);
      }
      expect(
        (await get(fx.boss, '/performance/leaderboard', { role: 'MANAGER' }))
          .status,
      ).toBe(400);

      // The recruiter list has no team lead and the same numbers as with the setting off.
      const recruiters = await leaderboard(fx.boss, { q: run });
      expect(recruiters.items.map((r) => r.userId)).not.toContain(fx.tl.id);
      expect(rowOf(recruiters, fx.ann)).toMatchObject({
        submissions: 3,
        joinings: 1,
      });
      expect(rowOf(recruiters, fx.cara)).toMatchObject({
        submissions: 2,
        joinings: 2,
      });
    });

    it('lets only the Owner and the team lead’s Manager set a team lead’s targets', async () => {
      expect((await target(fx.boss, fx.tl)).status).toBe(200);
      const byManager = await target(fx.manager, fx.tl, {
        submissionsTarget: 35,
      });
      expect(byManager.status).toBe(200);
      expect((byManager.body as TargetResponse).setBy.id).toBe(fx.manager.id);
      expect((await target(fx.manager, fx.thirdTl)).status).toBe(404);
      expect((await target(fx.otherManager, fx.tl)).status).toBe(404);
      // A TL never sets a team lead's targets, their own included.
      expect((await target(fx.tl, fx.tl)).status).toBe(404);
      expect((await target(fx.tl, fx.otherTl)).status).toBe(404);
      expect((await target(fx.ann, fx.tl)).status).toBe(403);
      // Recruiters' targets work as before.
      expect((await target(fx.tl, fx.ann)).status).toBe(200);

      const mine = (await get(fx.tl, '/performance/me'))
        .body as MyPerformanceResponse;
      expect(mine).toMatchObject({
        submissionsTarget: 35,
        joiningsTarget: 3,
      });
      const row = rowOf(
        (await get(fx.boss, '/performance/leaderboard', {
          role: 'TL',
          q: run,
          pageSize: 100,
        }).then((r) => r.body)) as LeaderboardPage,
        fx.tl,
      );
      expect(row).toMatchObject({ submissionsTarget: 35, joiningsTarget: 3 });
    });

    it('goes back to recruiters only when turned off', async () => {
      expect((await setTl(fx.boss, false)).status).toBe(200);
      expect(await changeCount()).toBe(2);
      expect((await get(fx.tl, '/performance/me')).status).toBe(403);
      expect(
        (await get(fx.boss, '/performance/leaderboard', { role: 'TL' })).status,
      ).toBe(403);
      expect((await target(fx.boss, fx.tl)).status).toBe(404);
    });
  });
});
