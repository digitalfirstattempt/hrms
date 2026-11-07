import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { FUNNEL_STAGES, ROLES, type Role, type Stage } from '@fa/shared';
import request from 'supertest';
import {
  indiaDay,
  indiaDayStart,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type { MyOverviewResponse } from './../src/performance/dto/my-overview.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * My performance (T-782, F-068, D-118): `GET /performance/me/overview` is the caller's own month. The
 * acceptance check: a recruiter sees only their own funnel, heatmap and strengths, equal to a direct count and to
 * the leaderboard's own numbers; a TL or Manager sees their own personal numbers there, never their team's.
 */
describe('My performance (e2e, T-782)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;

  const now = new Date();
  const thisMonth = indiaDay(now).slice(0, 7);
  const monthStart = monthStartOf(indiaDay(now));
  const lastMonthInstant = new Date(
    indiaDayStart(monthStart).getTime() - 3 * 86_400_000,
  );
  const lastMonth = indiaDay(lastMonthInstant).slice(0, 7);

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

  async function overview(user: TestUser, query = {}) {
    const res = await get(user, '/performance/me/overview', query);
    expect(res.status).toBe(200);
    return res.body as MyOverviewResponse;
  }

  /**
   * A submission the owner made and moved through `path` (the stages it reached after Interested, one
   * log row each, written by `by`), now at `stage`. `logs: false` writes no stage log at all.
   */
  async function submit(
    owner: TestUser,
    options: {
      path?: Stage[];
      stage?: Stage;
      createdAt?: Date;
      by?: TestUser;
      logs?: boolean;
      joinedAt?: Date;
      archived?: boolean;
    } = {},
  ) {
    const at = options.createdAt ?? now;
    const by = options.by ?? owner;
    const path = options.path ?? [];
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
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.stage ?? path.at(-1) ?? 'INTERESTED',
        createdAt: at,
        archivedAt: options.archived ? now : null,
        ...(options.logs !== false && {
          stageChanges: {
            create: (['INTERESTED', ...path] as Stage[]).map((toStage) => ({
              toStage,
              changedById: by.id,
              createdAt: at,
            })),
          },
        }),
        ...(options.joinedAt && {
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

  /** The leaderboard's numbers and the funnel's first step, counted straight from the tables. */
  async function directCounts(user: TestUser, month: string) {
    const gte = indiaDayStart(`${month}-01`);
    const lt = indiaDayStart(nextMonthStartOf(`${month}-01`));
    const live = {
      archivedAt: null,
      candidate: { archivedAt: null },
      requirement: { archivedAt: null },
    };
    return {
      submissions: await prisma.submission.count({
        where: { ...live, ownerId: user.id, createdAt: { gte, lt } },
      }),
      joinings: await prisma.submission.count({
        where: {
          ...live,
          ownerId: user.id,
          stage: 'JOINED',
          joining: {
            joiningDate: {
              gte: toDbDate(`${month}-01`),
              lt: toDbDate(nextMonthStartOf(`${month}-01`)),
            },
          },
        },
      }),
      moves: await prisma.submissionStageChange.count({
        where: {
          changedById: user.id,
          createdAt: { gte, lt },
          submission: live,
        },
      }),
    };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /**
   * Owner → Manager → TL → Ann, Bea, Cara (recruiters, so Ann has two colleagues); Manager → other TL;
   * other Manager; Solo (a recruiter with no line manager); Accounts under the Manager.
   */
  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager', boss.id);
    const otherManager = await person('MANAGER', 'other manager', boss.id);
    const tl = await person('TL', 'tl', manager.id);
    const otherTl = await person('TL', 'other tl', manager.id);
    const ann = await person('RECRUITER', 'ann', tl.id);
    const bea = await person('RECRUITER', 'bea', tl.id);
    const cara = await person('RECRUITER', 'cara', tl.id);
    const solo = await person('RECRUITER', 'solo');
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      ann,
      bea,
      cara,
      solo,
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

    // Ann, this month, ten submissions: two stay at Interested, five stop at CV submitted, one is
    // dropped after CV submitted, one reaches Screening, one goes all the way and joins.
    await submit(fx.ann);
    await submit(fx.ann);
    for (let i = 0; i < 5; i++) {
      await submit(fx.ann, { path: ['CV_SUBMITTED'] });
    }
    await submit(fx.ann, { path: ['CV_SUBMITTED', 'DROPPED'] });
    await submit(fx.ann, { path: ['CV_SUBMITTED', 'SCREENING'] });
    await submit(fx.ann, {
      path: [
        'CV_SUBMITTED',
        'SCREENING',
        'INTERVIEW_SCHEDULED',
        'INTERVIEW_COMPLETED',
        'SELECTED',
        'JOINED',
      ],
      joinedAt: now,
    });
    // Not Ann's activity or not live: an archived submission with a move of hers, a move by her
    // Manager on one of her submissions, and a submission and a move from last month.
    await submit(fx.ann, { path: ['CV_SUBMITTED'], archived: true });
    await submit(fx.ann, { path: ['CV_SUBMITTED'], by: fx.manager });
    await submit(fx.ann, {
      path: ['CV_SUBMITTED', 'SCREENING', 'SELECTED', 'JOINED'],
      createdAt: lastMonthInstant,
      joinedAt: lastMonthInstant,
    });
    // Bea and Cara, ten each: three reach CV submitted; Bea sends two of them on to Screening, Cara all three.
    for (const owner of [fx.bea, fx.cara]) {
      for (let i = 0; i < 7; i++) await submit(owner);
      for (let i = 0; i < 3; i++) {
        const onward = owner === fx.cara || i < 2;
        await submit(owner, {
          path: onward ? ['CV_SUBMITTED', 'SCREENING'] : ['CV_SUBMITTED'],
        });
      }
    }
    // The line managers' own submissions, and a Team Lead's team's work that must not reach them.
    await submit(fx.manager);
    await submit(fx.manager, { path: ['CV_SUBMITTED'] });
    await submit(fx.tl);
    await submit(fx.tl);
    await submit(fx.tl, { path: ['CV_SUBMITTED'] });
    // Solo: stage Screening with no stage log at all (data written outside the app).
    await submit(fx.solo, { stage: 'SCREENING', logs: false });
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
      await request(app.getHttpServer())
        .get('/api/v1/performance/me/overview')
        .expect(401);
    });

    it('opens to Managers, Team Leads and Recruiters only', async () => {
      const allowed: Role[] = ['MANAGER', 'TL', 'RECRUITER'];
      const byRole: Record<Role, TestUser> = {
        BOSS: fx.boss,
        MANAGER: fx.manager,
        TL: fx.tl,
        RECRUITER: fx.ann,
        ACCOUNTS: fx.accounts,
      };
      for (const role of ROLES) {
        const res = await get(byRole[role], '/performance/me/overview');
        expect(res.status, role).toBe(allowed.includes(role) ? 200 : 403);
      }
    });

    it('never takes a person from the request', async () => {
      const res = await get(fx.ann, '/performance/me/overview', {
        userId: fx.bea.id,
      });
      expect(res.status).toBe(400);
    });

    it('refuses a month that is not YYYY-MM', async () => {
      for (const month of ['2026-13', '2026-1', 'October']) {
        const res = await get(fx.ann, '/performance/me/overview', { month });
        expect(res.status, month).toBe(400);
      }
    });
  });

  describe('a recruiter', () => {
    it('sees the leaderboard numbers and a direct count', async () => {
      const mine = await overview(fx.ann);
      const direct = await directCounts(fx.ann, thisMonth);
      expect(mine.month).toBe(thisMonth);
      expect(mine.submissions).toBe(direct.submissions);
      expect(mine.joinings).toBe(direct.joinings);
      expect(mine.funnel[0]?.reached).toBe(direct.submissions);
      expect(direct).toMatchObject({ submissions: 11, joinings: 1 });

      const board = await get(fx.ann, '/performance/me');
      expect(board.status).toBe(200);
      expect(board.body).toMatchObject({
        submissions: mine.submissions,
        joinings: mine.joinings,
      });
    });

    it("sees the funnel of this month's submissions by stage", async () => {
      const mine = await overview(fx.ann);
      expect(mine.funnel.map((s) => s.stage)).toEqual([...FUNNEL_STAGES]);
      // 11 submissions this month: the archived one is left out; the one the Manager moved is still hers.
      expect(mine.funnel.map((s) => s.reached)).toEqual([11, 9, 2, 1, 1, 1, 1]);
      expect(mine.dropped).toBe(1);
    });

    it('sees the heatmap of the stage moves she wrote, one entry per day', async () => {
      const mine = await overview(fx.ann);
      const direct = await directCounts(fx.ann, thisMonth);
      const days = mine.activity.days;
      expect(days[0]?.day).toBe(`${thisMonth}-01`);
      expect(days.length).toBe(
        Math.round(
          (toDbDate(nextMonthStartOf(`${thisMonth}-01`)).getTime() -
            toDbDate(`${thisMonth}-01`).getTime()) /
            86_400_000,
        ),
      );
      expect(mine.activity.total).toBe(direct.moves);
      expect(days.reduce((sum, d) => sum + d.moves, 0)).toBe(direct.moves);
      // Her ten live submissions' moves: 2 + 5x2 + 3 + 3 + 7. The Manager's move on another one is not hers.
      expect(direct.moves).toBe(25);
      expect(days.find((d) => d.day === indiaDay(now))?.moves).toBe(25);
    });

    it('is told her strengths and weak areas against the team', async () => {
      const mine = await overview(fx.ann);
      expect(mine.teamSize).toBe(2);
      const [interestedToCv, cvToScreening, screeningToInterview] =
        mine.conversions;
      // 9 of 11 reach CV submitted against 6 of 20 for Bea and Cara: a strength.
      expect(interestedToCv).toMatchObject({
        from: 'INTERESTED',
        to: 'CV_SUBMITTED',
        ownPercent: 81.8,
        teamPercent: 30,
        verdict: 'STRENGTH',
      });
      // 2 of 9 go on to Screening against 5 of 6: a weak area.
      expect(cvToScreening).toMatchObject({
        ownPercent: 22.2,
        teamPercent: 83.3,
        verdict: 'WEAK',
      });
      // Only 2 reached Screening: too few to judge.
      expect(screeningToInterview?.verdict).toBe('NOT_ENOUGH_DATA');
    });

    it("returns no colleague's id, name or number", async () => {
      const res = await get(fx.ann, '/performance/me/overview');
      const text = JSON.stringify(res.body);
      for (const other of [fx.bea, fx.cara, fx.tl, fx.manager]) {
        expect(text).not.toContain(other.id);
      }
      expect(text).not.toContain(`Deepa ${run}`);
    });

    it("does not change with a colleague's work", async () => {
      const before = await overview(fx.bea);
      const ann = await overview(fx.ann);
      expect(before.submissions).toBe(10);
      expect(before.funnel.map((s) => s.reached)).toEqual([
        10, 3, 2, 0, 0, 0, 0,
      ]);
      expect(ann.submissions).toBe(11);
    });

    it('reads a past month from its own dates', async () => {
      const last = await overview(fx.ann, { month: lastMonth });
      const direct = await directCounts(fx.ann, lastMonth);
      expect(last.month).toBe(lastMonth);
      expect(last.submissions).toBe(direct.submissions);
      expect(last.joinings).toBe(direct.joinings);
      // The move to Selected skipped two stages; a later stage reached counts the ones before it.
      expect(last.funnel.map((s) => s.reached)).toEqual([1, 1, 1, 1, 1, 1, 1]);
      expect(last.activity.total).toBe(direct.moves);
    });

    it('counts a stage reached from the stage it sits at when there is no log', async () => {
      const solo = await overview(fx.solo);
      expect(solo.funnel.map((s) => s.reached)).toEqual([1, 1, 1, 0, 0, 0, 0]);
      expect(solo.activity.total).toBe(0);
    });

    it('has no team to compare with when nobody reports to the same person', async () => {
      const solo = await overview(fx.solo);
      expect(solo.teamSize).toBe(0);
      for (const row of solo.conversions) {
        expect(row.teamPercent).toBeNull();
        expect(row.verdict).toBe('NOT_ENOUGH_DATA');
      }
    });
  });

  describe('a Team Lead and a Manager', () => {
    it("see their own personal numbers, not their team's", async () => {
      const tl = await overview(fx.tl);
      expect(tl.submissions).toBe(3);
      expect(tl.funnel.map((s) => s.reached)).toEqual([3, 1, 0, 0, 0, 0, 0]);
      const manager = await overview(fx.manager);
      expect(manager.submissions).toBe(2);
      expect(manager.funnel.map((s) => s.reached)).toEqual([
        2, 1, 0, 0, 0, 0, 0,
      ]);
    });

    it('count the moves they wrote, including on a recruiter’s submission', async () => {
      const direct = await directCounts(fx.manager, thisMonth);
      const manager = await overview(fx.manager);
      expect(manager.activity.total).toBe(direct.moves);
      // Their own two submissions' 3 moves plus the 2 they wrote on one of Ann's.
      expect(direct.moves).toBe(5);
    });

    it('have a team only among people of their own role under the same line manager', async () => {
      // The Team Lead's only colleague is the other TL: fewer than two, so no team figure.
      expect((await overview(fx.tl)).teamSize).toBe(0);
      expect((await overview(fx.manager)).teamSize).toBe(0);
    });
  });
});
