import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  indiaDay,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  CompareRecruiterPage,
  RecruiterComparisonResponse,
} from './../src/reports/dto/compare.response.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Recruiter comparison (T-772, F-074, D-046). Acceptance: two recruiters show the same numbers as
 * the Recruiter report for the same days, and a Manager cannot pick someone outside their scope.
 * Names carry this run's id and the Recruiter report is searched for it, so its rows are exact.
 */
describe('Recruiter comparison (e2e, T-772)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];

  const now = new Date();
  const today = indiaDay(now);
  const monthStart = monthStartOf(today);
  const month = monthStart.slice(0, 7);
  const monthEnd = monthEndOf(monthStart);

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /**
   * Owner → Manager A → TL A → Recruiter 1 and 2; Owner → Manager B → TL B → Recruiter 3; Accounts.
   * Recruiter 1 also works a job of Manager B's client, which Manager A's counts must leave out.
   */
  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager a', boss.id);
    const otherManager = await person('MANAGER', 'manager b', boss.id);
    const tl = await person('TL', 'tl a', manager.id);
    const otherTl = await person('TL', 'tl b', otherManager.id);
    const first = await person('RECRUITER', 'recruiter one', tl.id);
    const second = await person('RECRUITER', 'recruiter two', tl.id);
    const outsider = await person('RECRUITER', 'recruiter three', otherTl.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);

    const job = async (label: string, managerId: string) => {
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${label}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Deepa ${run} ${label} job`,
          openings: 3,
          createdById: managerId,
        },
        select: { id: true },
      });
      requirementIds.push(requirement.id);
      return requirement.id;
    };
    const jobA = await job('Textiles', manager.id);
    const jobB = await job('Mills', otherManager.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      first,
      second,
      outsider,
      accounts,
      jobA,
      jobB,
    };
  }

  async function submit(
    owner: TestUser,
    requirementId: string,
    stage: 'INTERESTED' | 'JOINED' = 'INTERESTED',
    selected = false,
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
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage,
        ...(selected && {
          stageChanges: {
            create: { toStage: 'SELECTED', changedById: fx.manager.id },
          },
        }),
      },
      select: { id: true },
    });
  }

  async function data() {
    const { first, second, outsider, jobA, jobB, manager } = fx;
    const joined = await submit(first, jobA, 'JOINED', true);
    await submit(first, jobA);
    await submit(first, jobA);
    await submit(first, jobB);
    await submit(second, jobA);
    await submit(outsider, jobB);
    await prisma.interview.create({
      data: {
        submissionId: joined.id,
        scheduledAt: now,
        createdById: manager.id,
      },
    });
    await prisma.joining.create({
      data: {
        submissionId: joined.id,
        joiningDate: toDbDate(today),
        createdById: manager.id,
      },
    });
    // Recruiter one has a target for the month, recruiter two none.
    await prisma.performanceTarget.create({
      data: {
        userId: first.id,
        month: toDbDate(monthStart),
        submissionsTarget: 8,
        joiningsTarget: 2,
        setById: manager.id,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
    await data();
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
    await prisma.performanceTarget.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function compare(
    user: TestUser,
    ids: string[],
    extra: Record<string, string> = {},
    status = 200,
  ) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/compare')
      .query({ userIds: ids, ...extra })
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as RecruiterComparisonResponse;
  }

  /** The Recruiter report for the same days, by name: the numbers the comparison must repeat. */
  async function recruiterReport(user: TestUser) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/RECRUITER')
      .query({ q: run, from: monthStart, to: monthEnd })
      .set('Cookie', await sessionFor(user))
      .expect(200);
    const body = res.body as ReportResponse;
    const col = (key: string) => body.columns.findIndex((c) => c.key === key);
    return new Map(
      body.items.map((row) => [
        row.id,
        {
          submissions: row.cells[col('submissions')],
          interviews: row.cells[col('interviews')],
          selections: row.cells[col('selections')],
          joinings: row.cells[col('joinings')],
          successPercent: row.cells[col('success')],
        },
      ]),
    );
  }

  const countsOf = (row: RecruiterComparisonResponse['items'][number]) => ({
    submissions: row.submissions,
    interviews: row.interviews,
    selections: row.selections,
    joinings: row.joinings,
    successPercent: row.successPercent,
  });

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/reports/compare')
      .query({ userIds: [fx.first.id, fx.second.id] })
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/reports/compare/people')
      .expect(401);
  });

  it('Owner: shows the same numbers as the Recruiter report, in the order asked', async () => {
    const body = await compare(fx.boss, [fx.second.id, fx.first.id]);
    expect(body.month).toBe(month);
    expect([body.from, body.to]).toEqual([monthStart, monthEnd]);
    expect(body.items.map((r) => r.id)).toEqual([fx.second.id, fx.first.id]);
    const report = await recruiterReport(fx.boss);
    for (const row of body.items)
      expect(countsOf(row)).toEqual(report.get(row.id));
    const first = body.items[1]!;
    expect(countsOf(first)).toEqual({
      submissions: 4,
      interviews: 1,
      selections: 1,
      joinings: 1,
      successPercent: 25,
    });
    expect(first.teamLead).toBe(`Deepa ${run} tl a`);
  });

  it('adds the month targets and the percent of each, empty when none is set', async () => {
    const body = await compare(fx.boss, [fx.first.id, fx.second.id]);
    const [first, second] = body.items;
    expect(first).toMatchObject({
      submissionsTarget: 8,
      joiningsTarget: 2,
      submissionsTargetPercent: 50,
      joiningsTargetPercent: 50,
    });
    expect(second).toMatchObject({
      submissionsTarget: 0,
      joiningsTarget: 0,
      submissionsTargetPercent: null,
      joiningsTargetPercent: null,
    });
  });

  it('Manager: counts only their own clients, as their Recruiter report does', async () => {
    const body = await compare(fx.manager, [fx.first.id, fx.second.id]);
    const report = await recruiterReport(fx.manager);
    for (const row of body.items)
      expect(countsOf(row)).toEqual(report.get(row.id));
    // The submission on the other Manager's client is left out of Manager A's view.
    expect(body.items[0]?.submissions).toBe(3);
    const owner = await compare(fx.boss, [fx.first.id, fx.second.id]);
    expect(owner.items[0]?.submissions).toBe(4);
  });

  it('Team Lead: compares their own team', async () => {
    const body = await compare(fx.tl, [fx.first.id, fx.second.id]);
    const report = await recruiterReport(fx.tl);
    for (const row of body.items)
      expect(countsOf(row)).toEqual(report.get(row.id));
  });

  it('refuses anyone outside the scope with a 404 that does not say who exists', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/compare')
      .query({ userIds: [fx.first.id, fx.outsider.id] })
      .set('Cookie', await sessionFor(fx.manager))
      .expect(404);
    const missing = await request(app.getHttpServer())
      .get('/api/v1/reports/compare')
      .query({ userIds: [fx.first.id, randomUUID()] })
      .set('Cookie', await sessionFor(fx.manager))
      .expect(404);
    expect((res.body as { message: string }).message).toBe(
      (missing.body as { message: string }).message,
    );
    await compare(fx.tl, [fx.first.id, fx.outsider.id], {}, 404);
    // Owner can pick across managers.
    await compare(fx.boss, [fx.first.id, fx.outsider.id]);
  });

  it('refuses people who are not recruiters, archived people and the caller', async () => {
    await compare(fx.manager, [fx.first.id, fx.tl.id], {}, 404);
    await compare(fx.manager, [fx.first.id, fx.manager.id], {}, 404);
    await prisma.user.update({
      where: { id: fx.second.id },
      data: { archivedAt: now },
    });
    try {
      await compare(fx.boss, [fx.first.id, fx.second.id], {}, 404);
    } finally {
      await prisma.user.update({
        where: { id: fx.second.id },
        data: { archivedAt: null },
      });
    }
  });

  it('holds two to five recruiters, each once, with a real month', async () => {
    await compare(fx.boss, [fx.first.id], {}, 400);
    await compare(fx.boss, [], {}, 400);
    await compare(fx.boss, [fx.first.id, fx.first.id], {}, 400);
    await compare(fx.boss, [fx.first.id, 'not-an-id'], {}, 400);
    await compare(
      fx.boss,
      Array.from({ length: 6 }, () => randomUUID()),
      {},
      400,
    );
    await compare(
      fx.boss,
      [fx.first.id, fx.second.id],
      { month: '2026-13' },
      400,
    );
    await request(app.getHttpServer())
      .get('/api/v1/reports/compare')
      .set('Cookie', await sessionFor(fx.boss))
      .expect(400);
  });

  it('counts another month from its own days and targets', async () => {
    const body = await compare(fx.boss, [fx.first.id, fx.second.id], {
      month: '2020-02',
    });
    expect([body.from, body.to]).toEqual(['2020-02-01', '2020-02-29']);
    for (const row of body.items) {
      expect(countsOf(row)).toEqual({
        submissions: 0,
        interviews: 0,
        selections: 0,
        joinings: 0,
        successPercent: null,
      });
      expect(row.submissionsTarget).toBe(0);
    }
  });

  it('Accounts and Recruiter get 403', async () => {
    await compare(fx.accounts, [fx.first.id, fx.second.id], {}, 403);
    await compare(fx.first, [fx.first.id, fx.second.id], {}, 403);
    for (const user of [fx.accounts, fx.first]) {
      await request(app.getHttpServer())
        .get('/api/v1/reports/compare/people')
        .set('Cookie', await sessionFor(user))
        .expect(403);
    }
  });

  describe('people to pick from', () => {
    async function people(user: TestUser, extra: Record<string, string> = {}) {
      const res = await request(app.getHttpServer())
        .get('/api/v1/reports/compare/people')
        .query({ q: run, ...extra })
        .set('Cookie', await sessionFor(user))
        .expect(200);
      return res.body as CompareRecruiterPage;
    }

    it('Owner: every recruiter; Manager and TL: only their own, by name', async () => {
      const all = await people(fx.boss);
      expect(all.items.map((p) => p.id)).toEqual([
        fx.first.id,
        fx.outsider.id,
        fx.second.id,
      ]);
      expect(all.total).toBe(3);
      for (const user of [fx.manager, fx.tl]) {
        const mine = await people(user);
        expect(mine.items.map((p) => p.id)).toEqual([
          fx.first.id,
          fx.second.id,
        ]);
        expect(mine.total).toBe(2);
      }
      expect((await people(fx.otherManager)).items.map((p) => p.id)).toEqual([
        fx.outsider.id,
      ]);
    });

    it('searches and pages', async () => {
      const found = await people(fx.boss, { q: `${run} recruiter two` });
      expect(found.items.map((p) => p.id)).toEqual([fx.second.id]);
      expect(found.items[0]?.teamLead).toBe(`Deepa ${run} tl a`);
      const page = await people(fx.boss, { page: '2', pageSize: '2' });
      expect(page.items.map((p) => p.id)).toEqual([fx.second.id]);
      expect(page.total).toBe(3);
    });
  });
});
