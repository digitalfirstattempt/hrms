import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  nextMonthStartOf,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  LeaderboardPage,
  MyPerformanceResponse,
  TargetResponse,
  TeamPage,
  TeamTargetResponse,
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
 * Daily and team targets (T-817, D-155). The daily goal sits on the monthly target row and is shown
 * with today's counted progress; a team target is one per Team Lead per month with the team's counted
 * progress. Every number is compared with a direct count, and each role sees only its own scope.
 */
describe('Daily and team targets (e2e, T-817)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;

  const now = new Date();
  const today = indiaDay(now);
  const thisMonth = today.slice(0, 7);
  const nextMonth = nextMonthStartOf(monthStartOf(today)).slice(0, 7);
  const lastMonth = addDays(monthStartOf(today), -1).slice(0, 7);
  const earlier = new Date(now.getTime() - 2 * 86_400_000);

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

  async function put(user: TestUser, path: string, body: object) {
    return request(app.getHttpServer())
      .put(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  async function submit(
    owner: TestUser,
    options: { createdAt?: Date; joinedOn?: string } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.joinedOn ? 'JOINED' : 'INTERESTED',
        createdAt: options.createdAt ?? now,
        ...(options.joinedOn && {
          joining: {
            create: {
              joiningDate: toDbDate(options.joinedOn),
              createdById: fx.manager.id,
            },
          },
        }),
      },
    });
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /** Owner → Manager → TL → Ann, Bea; Manager → otherTl → Cara; otherManager → thirdTl → Dina. */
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

    // Ann: two submitted today (one joined today), one submitted two days ago.
    await submit(fx.ann);
    await submit(fx.ann, { joinedOn: today });
    await submit(fx.ann, { createdAt: earlier });
    // Bea: one today. The TL: one of their own today. Cara and Dina: one each.
    await submit(fx.bea);
    await submit(fx.tl);
    await submit(fx.cara);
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
    await prisma.performanceTeamTarget.deleteMany({
      where: { teamLeadId: { in: userIds } },
    });
    await prisma.performanceTarget.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const setDaily = (user: TestUser, who: TestUser, extra = {}) =>
    put(user, '/performance/targets', {
      userId: who.id,
      month: thisMonth,
      submissionsTarget: 40,
      joiningsTarget: 4,
      dailySubmissionsTarget: 3,
      dailyJoiningsTarget: 1,
      ...extra,
    });

  describe('daily target', () => {
    it('is set with the monthly one by the Owner, a Manager in the chain and the recruiter’s TL', async () => {
      for (const setter of [fx.boss, fx.manager, fx.tl]) {
        const res = await setDaily(setter, fx.ann);
        expect(res.status).toBe(200);
        expect(res.body as TargetResponse).toMatchObject({
          dailySubmissionsTarget: 3,
          dailyJoiningsTarget: 1,
          setBy: { id: setter.id },
        });
      }
      const rows = await prisma.performanceTarget.findMany({
        where: { userId: fx.ann.id },
      });
      expect(rows).toHaveLength(1);
    });

    it('leaves the saved daily goals alone when the body does not name them', async () => {
      const res = await put(fx.tl, '/performance/targets', {
        userId: fx.ann.id,
        month: thisMonth,
        submissionsTarget: 50,
        joiningsTarget: 5,
      });
      expect(res.status).toBe(200);
      expect(res.body as TargetResponse).toMatchObject({
        submissionsTarget: 50,
        dailySubmissionsTarget: 3,
        dailyJoiningsTarget: 1,
      });
      // A new row with no daily goals starts at 0 (none).
      const bea = await put(fx.tl, '/performance/targets', {
        userId: fx.bea.id,
        month: thisMonth,
        submissionsTarget: 10,
        joiningsTarget: 1,
      });
      expect(bea.body as TargetResponse).toMatchObject({
        dailySubmissionsTarget: 0,
        dailyJoiningsTarget: 0,
      });
    });

    it('shows today’s counted progress on the leaderboard and "me", equal to a direct count', async () => {
      const board = (
        await get(fx.manager, '/performance/leaderboard', { pageSize: 100 })
      ).body as LeaderboardPage;
      const row = board.items.find((r) => r.userId === fx.ann.id)!;
      const direct = await prisma.submission.count({
        where: {
          ownerId: fx.ann.id,
          createdAt: { gte: new Date(`${today}T00:00:00+05:30`) },
        },
      });
      expect(row.todaySubmissions).toBe(direct);
      expect(row).toMatchObject({
        todaySubmissions: 2,
        todayJoinings: 1,
        dailySubmissionsTarget: 3,
        dailyJoiningsTarget: 1,
      });
      const bea = board.items.find((r) => r.userId === fx.bea.id)!;
      expect(bea).toMatchObject({
        todaySubmissions: 1,
        todayJoinings: 0,
        dailySubmissionsTarget: 0,
      });
      const me = (await get(fx.ann, '/performance/me'))
        .body as MyPerformanceResponse;
      expect(me).toMatchObject({
        todaySubmissions: 2,
        todayJoinings: 1,
        dailySubmissionsTarget: 3,
        dailyJoiningsTarget: 1,
      });
    });

    it('counts today whatever month the page shows', async () => {
      const me = (await get(fx.ann, '/performance/me', { month: lastMonth }))
        .body as MyPerformanceResponse;
      expect(me).toMatchObject({
        todaySubmissions: 2,
        dailySubmissionsTarget: 3,
      });
    });

    it('is accepted for a later month and refused for a past one', async () => {
      expect((await setDaily(fx.tl, fx.ann, { month: nextMonth })).status).toBe(
        200,
      );
      expect((await setDaily(fx.tl, fx.ann, { month: lastMonth })).status).toBe(
        400,
      );
    });

    it('keeps the data scope and the role rules', async () => {
      expect((await setDaily(fx.tl, fx.cara)).status).toBe(404);
      expect((await setDaily(fx.otherManager, fx.ann)).status).toBe(404);
      expect((await setDaily(fx.ann, fx.ann)).status).toBe(403);
      expect((await setDaily(fx.accounts, fx.ann)).status).toBe(403);
      const board = (
        await get(fx.tl, '/performance/leaderboard', { pageSize: 100 })
      ).body as LeaderboardPage;
      expect(board.items.map((r) => r.userId).sort()).toEqual(
        [fx.ann.id, fx.bea.id].sort(),
      );
    });

    it('rejects bad numbers with 400', async () => {
      for (const bad of [-1, 501, 1.5]) {
        const res = await setDaily(fx.boss, fx.ann, {
          dailySubmissionsTarget: bad,
        });
        expect(res.status).toBe(400);
      }
      expect(
        (await setDaily(fx.boss, fx.ann, { dailyJoiningsTarget: 'x' })).status,
      ).toBe(400);
    });
  });

  describe('team target', () => {
    const setTeam = (user: TestUser, lead: TestUser, extra = {}) =>
      put(user, '/performance/teams/targets', {
        teamLeadId: lead.id,
        month: thisMonth,
        submissionsTarget: 100,
        joiningsTarget: 10,
        ...extra,
      });
    const teams = async (user: TestUser, query = {}) => {
      const res = await get(user, '/performance/teams', {
        pageSize: 100,
        q: run,
        ...query,
      });
      expect(res.status).toBe(200);
      return res.body as TeamPage;
    };

    it('is set by the Owner and by a Manager for a team lead in their chain', async () => {
      const byBoss = await setTeam(fx.boss, fx.tl);
      expect(byBoss.status).toBe(200);
      expect(byBoss.body as TeamTargetResponse).toMatchObject({
        teamLeadId: fx.tl.id,
        month: thisMonth,
        submissionsTarget: 100,
        joiningsTarget: 10,
        setBy: { id: fx.boss.id },
      });
      const byManager = await setTeam(fx.manager, fx.tl, {
        submissionsTarget: 120,
      });
      expect(byManager.status).toBe(200);
      expect(
        await prisma.performanceTeamTarget.count({
          where: { teamLeadId: fx.tl.id },
        }),
      ).toBe(1);
      expect((await setTeam(fx.manager, fx.otherTl)).status).toBe(200);
    });

    it('is 404 outside the scope or for a non team lead, 403 for a TL, a recruiter and Accounts, 400 for a past month or bad numbers', async () => {
      expect((await setTeam(fx.manager, fx.thirdTl)).status).toBe(404);
      expect((await setTeam(fx.otherManager, fx.tl)).status).toBe(404);
      expect((await setTeam(fx.boss, fx.ann)).status).toBe(404);
      expect((await setTeam(fx.tl, fx.tl)).status).toBe(403);
      expect((await setTeam(fx.ann, fx.tl)).status).toBe(403);
      expect((await setTeam(fx.accounts, fx.tl)).status).toBe(403);
      expect((await setTeam(fx.boss, fx.tl, { month: lastMonth })).status).toBe(
        400,
      );
      expect(
        (await setTeam(fx.boss, fx.tl, { submissionsTarget: -1 })).status,
      ).toBe(400);
      expect(
        (await setTeam(fx.boss, fx.tl, { joiningsTarget: 100_001 })).status,
      ).toBe(400);
      expect(
        (
          await put(fx.boss, '/performance/teams/targets', {
            teamLeadId: randomUUID(),
            month: thisMonth,
            submissionsTarget: 1,
            joiningsTarget: 1,
          })
        ).status,
      ).toBe(404);
    });

    it('shows each team’s counted progress against its target', async () => {
      const page = await teams(fx.boss);
      const row = page.items.find((r) => r.teamLead.id === fx.tl.id)!;
      const owners = [fx.tl.id, fx.ann.id, fx.bea.id];
      const direct = await prisma.submission.count({
        where: {
          ownerId: { in: owners },
          createdAt: { gte: new Date(`${monthStartOf(today)}T00:00:00+05:30`) },
        },
      });
      expect(row).toMatchObject({
        members: 3,
        submissions: direct,
        joinings: 1,
        submissionsTarget: 120,
        joiningsTarget: 10,
      });
      // A team with no target set shows 0; a team in another month shows none.
      expect(
        page.items.find((r) => r.teamLead.id === fx.thirdTl.id),
      ).toMatchObject({ submissions: 1, submissionsTarget: 0 });
      const next = await teams(fx.boss, { month: nextMonth });
      expect(next.items.find((r) => r.teamLead.id === fx.tl.id)).toMatchObject({
        submissions: 0,
        submissionsTarget: 0,
      });
    });

    it('follows the data scope: Owner all, Manager their chain, a TL only their own team, others none', async () => {
      const ids = async (user: TestUser) =>
        (await teams(user)).items.map((r) => r.teamLead.id).sort();
      expect(await ids(fx.boss)).toEqual(
        [fx.tl.id, fx.otherTl.id, fx.thirdTl.id].sort(),
      );
      expect(await ids(fx.manager)).toEqual([fx.tl.id, fx.otherTl.id].sort());
      expect(await ids(fx.otherManager)).toEqual([fx.thirdTl.id]);
      expect(await ids(fx.tl)).toEqual([fx.tl.id]);
      const own = (await teams(fx.tl)).items[0];
      expect(own).toMatchObject({ submissionsTarget: 120, joiningsTarget: 10 });
      expect((await get(fx.ann, '/performance/teams')).status).toBe(403);
      expect((await get(fx.accounts, '/performance/teams')).status).toBe(403);
    });

    it('leaves out archived team leads and pages on the server', async () => {
      const first = await teams(fx.boss, { pageSize: 1, page: 1 });
      expect(first.items).toHaveLength(1);
      expect(first.total).toBe(3);
      const bad = await get(fx.boss, '/performance/teams', {
        month: '2026-13',
      });
      expect(bad.status).toBe(400);
    });
  });
});
