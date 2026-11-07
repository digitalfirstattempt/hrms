import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  APP_SETTINGS,
  POINT_KINDS,
  POINT_SETTING_KEY,
  ROLES,
  type PointValues,
} from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  LeaderboardPage,
  MyPerformanceResponse,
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
 * Points and activity badges (T-813, D-141). The acceptance check: a person's score equals a direct
 * count of their live data times the Owner's point values, a changed point setting changes the next
 * score, a badge appears exactly when its rule holds, and the scope is the leaderboard's.
 */
const KEYS = POINT_KINDS.map((kind) => POINT_SETTING_KEY[kind]);
const DEFAULTS: PointValues = {
  submission: 1,
  interview: 2,
  selection: 5,
  joining: 10,
};

describe('Points and badges (e2e, T-813)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;

  const now = new Date();
  const monthStart = monthStartOf(indiaDay(now));
  const thisMonth = indiaDay(now).slice(0, 7);
  const lastMonthInstant = new Date(
    indiaDayStart(monthStart).getTime() - 3 * 86_400_000,
  );
  const lastMonth = indiaDay(lastMonthInstant).slice(0, 7);
  const earlier = addDays(monthStart, -3);

  const person = (
    role: Parameters<typeof createDeepa>[0],
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function get(user: TestUser, path: string, query = {}) {
    return request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));
  }

  async function setPoint(
    user: TestUser,
    kind: keyof PointValues,
    value: unknown,
  ) {
    return request(app.getHttpServer())
      .put(`/api/v1/settings/app/${POINT_SETTING_KEY[kind]}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ value });
  }

  async function board(user: TestUser, query: Record<string, string> = {}) {
    const res = await get(user, '/performance/leaderboard', {
      pageSize: 100,
      ...query,
    });
    expect(res.status).toBe(200);
    return res.body as LeaderboardPage;
  }
  const rowOf = (page: LeaderboardPage, user: TestUser) =>
    page.items.find((r) => r.userId === user.id);
  const rowFor = (page: LeaderboardPage, user: TestUser) => {
    const row = rowOf(page, user);
    if (!row) throw new Error(`${user.name} is not on the leaderboard.`);
    return row;
  };

  async function mine(user: TestUser, month?: string) {
    const res = await get(user, '/performance/me', month ? { month } : {});
    expect(res.status).toBe(200);
    return res.body as MyPerformanceResponse;
  }

  async function submit(
    owner: TestUser,
    options: {
      stage?: 'INTERESTED' | 'JOINED' | 'SELECTED';
      createdAt?: Date;
      joinedAt?: Date;
      selectedAt?: Date;
      archived?: boolean;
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
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const changes = [
      ...(options.selectedAt
        ? [
            {
              toStage: 'SELECTED' as const,
              changedById: fx.manager.id,
              createdAt: options.selectedAt,
            },
          ]
        : []),
      ...(options.joinedAt
        ? [
            {
              toStage: 'JOINED' as const,
              changedById: fx.manager.id,
              createdAt: options.joinedAt,
            },
          ]
        : []),
    ];
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.stage ?? 'INTERESTED',
        createdAt: options.createdAt ?? now,
        archivedAt: options.archived ? now : null,
        ...(changes.length > 0 && { stageChanges: { create: changes } }),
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

  const interview = (
    submissionId: string,
    scheduledAt: Date,
    status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' = 'SCHEDULED',
  ) =>
    prisma.interview.create({
      data: { submissionId, scheduledAt, status, createdById: fx.manager.id },
    });

  /** The four counts, straight from the tables with no shared code. */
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
      submission: await prisma.submission.count({
        where: { ...live, createdAt: { gte, lt } },
      }),
      interview: await prisma.interview.count({
        where: {
          status: { not: 'CANCELLED' },
          scheduledAt: { gte, lt },
          submission: live,
        },
      }),
      selection: await prisma.submission.count({
        where: {
          ...live,
          stageChanges: {
            some: { toStage: 'SELECTED', createdAt: { gte, lt } },
          },
        },
      }),
      joining: await prisma.submission.count({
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
  const worth = (counts: PointValues, points: PointValues) =>
    POINT_KINDS.reduce((sum, kind) => sum + counts[kind] * points[kind], 0);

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

    // Ann, this month: a joined one, a selected one and a new one count (3 submissions, 1 joining,
    // 1 selection); an archived one does not. Interviews that count: 2 (the joined and the selected
    // one); not counted: a cancelled round, a round on the archived submission, a round last month.
    // Last month: a submission that joined then, with one interview, so this month's joining is
    // not her first.
    const annJoined = await submit(fx.ann, {
      stage: 'JOINED',
      joinedAt: now,
    });
    const annSelected = await submit(fx.ann, {
      stage: 'SELECTED',
      selectedAt: now,
    });
    const annNew = await submit(fx.ann);
    const annArchived = await submit(fx.ann, { archived: true });
    const annEarlier = await submit(fx.ann, {
      stage: 'JOINED',
      createdAt: lastMonthInstant,
      joinedAt: lastMonthInstant,
    });
    await interview(annJoined.id, now);
    await interview(annSelected.id, now, 'COMPLETED');
    await interview(annNew.id, now, 'CANCELLED');
    await interview(annArchived.id, now);
    await interview(annEarlier.id, lastMonthInstant);
    // Bea: her first and only joining, this month.
    await submit(fx.bea, { stage: 'JOINED', joinedAt: now });
    // Cara: five joinings this month. Dina: one new submission, outside the Manager's chain.
    for (let i = 0; i < 5; i += 1) {
      await submit(fx.cara, { stage: 'JOINED', joinedAt: now });
    }
    await submit(fx.dina);
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.interview.deleteMany({ where: own });
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { id: requirementId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: { in: KEYS }, changedById: { in: userIds } },
    });
    await prisma.appSetting.deleteMany({
      where: { key: { in: KEYS }, updatedById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  /** Puts the four point settings back to the registry defaults between tests. */
  afterEach(async () => {
    await prisma.appSetting.deleteMany({
      where: { key: { in: KEYS }, updatedById: { in: userIds } },
    });
  });

  describe('score', () => {
    it('has the defaults 1, 2, 5, 10 in the registry', () => {
      for (const kind of POINT_KINDS) {
        expect(APP_SETTINGS[POINT_SETTING_KEY[kind]].default).toBe(
          DEFAULTS[kind],
        );
      }
    });

    it('equals a direct count of live data times the Owner’s points, on the leaderboard and on "me"', async () => {
      const page = await board(fx.boss, { q: run });
      expect(page.points).toEqual(DEFAULTS);
      for (const user of [fx.ann, fx.bea, fx.cara, fx.dina]) {
        const direct = await directCounts(user, thisMonth);
        const row = rowFor(page, user);
        expect(row.submissions, user.name).toBe(direct.submission);
        expect(row.interviews, user.name).toBe(direct.interview);
        expect(row.selections, user.name).toBe(direct.selection);
        expect(row.joinings, user.name).toBe(direct.joining);
        expect(row.score, user.name).toBe(worth(direct, DEFAULTS));
        if (user.id !== fx.dina.id) {
          expect((await mine(user)).score, user.name).toBe(row.score);
        }
      }
      // Pinned, so the direct count above cannot drift with the fixture: 3 + 2 x 2 + 5 + 10.
      expect(rowFor(page, fx.ann)).toMatchObject({
        submissions: 3,
        interviews: 2,
        selections: 1,
        joinings: 1,
        score: 22,
      });
    });

    it('counts a past month from its dates', async () => {
      const page = await board(fx.boss, { q: run, month: lastMonth });
      const direct = await directCounts(fx.ann, lastMonth);
      expect(rowFor(page, fx.ann)).toMatchObject({
        submissions: 1,
        interviews: 1,
        selections: 0,
        joinings: 1,
        score: worth(direct, DEFAULTS),
      });
      expect(rowFor(page, fx.ann).score).toBe(1 + 2 + 10);
    });

    it('changes at once when the Owner changes a point value', async () => {
      const before = (await mine(fx.ann)).score;
      expect(before).toBe(22);
      for (const [kind, value, score] of [
        ['joining', 20, 32],
        ['selection', 0, 17],
        ['interview', 7, 32],
        ['submission', 4, 31],
      ] as const) {
        await prisma.appSetting.deleteMany({
          where: { key: { in: KEYS }, updatedById: { in: userIds } },
        });
        expect((await setPoint(fx.boss, kind, value)).status).toBe(200);
        const after = await mine(fx.ann);
        expect(after.points[kind], kind).toBe(value);
        expect(after.score, kind).toBe(score);
        const row = rowFor(await board(fx.boss, { q: run }), fx.ann);
        expect(row.score, kind).toBe(score);
      }
    });

    it('lets only the Owner change a point value, and only to a whole number from 0 to 1000', async () => {
      expect((await setPoint(fx.manager, 'joining', 3)).status).toBe(403);
      expect((await setPoint(fx.ann, 'joining', 3)).status).toBe(403);
      for (const bad of [-1, 1001, 1.5, 'ten', null]) {
        expect(
          (await setPoint(fx.boss, 'joining', bad)).status,
          String(bad),
        ).toBe(400);
      }
      expect((await setPoint(fx.boss, 'joining', 0)).status).toBe(200);
      expect((await mine(fx.ann)).score).toBe(12);
    });
  });

  describe('ranking', () => {
    it('ranks by joinings by default and by score when asked, over the same people', async () => {
      // A joining worth nothing makes the order differ: Ann 12, Cara 5, Bea 1.
      expect((await setPoint(fx.boss, 'joining', 0)).status).toBe(200);
      const byJoinings = await board(fx.manager);
      const byScore = await board(fx.manager, { sort: 'score' });
      expect(byJoinings.sort).toBe('joinings');
      expect(byScore.sort).toBe('score');
      const order = (page: LeaderboardPage) =>
        page.items
          .filter((r) => r.name.includes(run))
          .map((r) => [r.userId, r.rank]);
      expect(order(byJoinings)).toEqual([
        [fx.cara.id, 1],
        [fx.ann.id, 2],
        [fx.bea.id, 3],
      ]);
      expect(order(byScore)).toEqual([
        [fx.ann.id, 1],
        [fx.cara.id, 2],
        [fx.bea.id, 3],
      ]);
      expect(byScore.total).toBe(byJoinings.total);
      expect(
        (await get(fx.manager, '/performance/leaderboard', { sort: 'luck' }))
          .status,
      ).toBe(400);
    });
  });

  describe('badges', () => {
    it('appear exactly when their rule holds', async () => {
      const page = await board(fx.manager);
      // Cara: 5 joinings, her first this month, top score of the Manager's chain (5 + 50).
      expect(rowFor(page, fx.cara)).toMatchObject({
        score: 55,
        badges: ['FIRST_JOINING', 'FIVE_JOININGS', 'TOP_OF_MONTH'],
      });
      // Bea: first joining only. Ann: a joining last month, so not first, and 1 joining is not 5.
      expect(rowFor(page, fx.bea).badges).toEqual(['FIRST_JOINING']);
      expect(rowFor(page, fx.ann).badges).toEqual([]);
    });

    it('follow the month: a first joining shows in the month it was dated', async () => {
      const page = await board(fx.manager, { month: lastMonth });
      expect(rowFor(page, fx.ann).badges).toEqual([
        'FIRST_JOINING',
        'TOP_OF_MONTH',
      ]);
      expect(rowFor(page, fx.cara).badges).toEqual([]);
    });

    it('give top of the month to the group’s highest score, the group of the one asking', async () => {
      // Team lead: the team is Ann and Bea, so Ann (22) is top of the month there.
      const team = await board(fx.tl);
      expect(rowFor(team, fx.ann).badges).toEqual(['TOP_OF_MONTH']);
      expect(rowFor(team, fx.bea).badges).toEqual(['FIRST_JOINING']);
      // The score decides, not the rank by joinings: with joinings worth 0, Ann stays top of her team.
      await setPoint(fx.boss, 'joining', 0);
      const reranked = await board(fx.tl, { sort: 'joinings' });
      expect(rowFor(reranked, fx.ann).badges).toEqual(['TOP_OF_MONTH']);
    });

    it('is the same on "me" as for the person’s own team', async () => {
      const ann = await mine(fx.ann);
      expect(ann.badges).toEqual(['TOP_OF_MONTH']);
      expect(ann).toMatchObject({
        submissions: 3,
        interviews: 2,
        selections: 1,
        joinings: 1,
        rank: 1,
        outOf: 2,
      });
      expect((await mine(fx.bea)).badges).toEqual(['FIRST_JOINING']);
      // Cara reports to another team lead and is alone in her team.
      expect((await mine(fx.cara)).badges).toEqual([
        'FIRST_JOINING',
        'FIVE_JOININGS',
        'TOP_OF_MONTH',
      ]);
      expect((await mine(fx.ann, lastMonth)).badges).toEqual([
        'FIRST_JOINING',
        'TOP_OF_MONTH',
      ]);
    });

    it('gives no badge to a person with no activity', async () => {
      const page = await board(fx.boss, {
        q: run,
        month: addDays(monthStart, -400).slice(0, 7),
      });
      for (const row of page.items) {
        expect(row.score).toBe(0);
        expect(row.badges).toEqual([]);
      }
    });
  });

  describe('scope', () => {
    it('shows each role the same people as before, with a score for each', async () => {
      const ids = async (user: TestUser) =>
        (await board(user, { q: run })).items.map((r) => r.userId).sort();
      expect(await ids(fx.tl)).toEqual([fx.ann.id, fx.bea.id].sort());
      expect(await ids(fx.manager)).toEqual(
        [fx.ann.id, fx.bea.id, fx.cara.id].sort(),
      );
      expect(await ids(fx.otherManager)).toEqual([fx.dina.id]);
      expect(await ids(fx.boss)).toEqual(
        [fx.ann.id, fx.bea.id, fx.cara.id, fx.dina.id].sort(),
      );
    });

    it('counts a person’s own submissions whoever asks', async () => {
      const asTl = rowFor(await board(fx.tl), fx.ann);
      const asOwner = rowFor(await board(fx.boss, { q: run }), fx.ann);
      expect(asTl).toMatchObject({
        submissions: asOwner.submissions,
        interviews: asOwner.interviews,
        selections: asOwner.selections,
        joinings: asOwner.joinings,
        score: asOwner.score,
      });
    });

    it('does not show a colleague’s score on "me"', async () => {
      const res = await get(fx.ann, '/performance/me');
      expect(JSON.stringify(res.body)).not.toContain(fx.bea.id);
      expect(res.body).not.toHaveProperty('items');
    });
  });
});
