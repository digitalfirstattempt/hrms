import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type { DashboardResponse } from './../src/dashboard/dto/dashboard.response.js';
import type { LeaderboardPage } from './../src/performance/dto/performance.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * One definition of "joinings" (T-432, D-095). A joining counts in the India month of its joining
 * date while its submission is live and at Joined now. The acceptance check: the same
 * recruiter-month shows the same joinings on Performance, Reports and the recruiter's dashboard.
 * A scheduled joining (not Joined), a dropped one, a Joined one with no joining row and an
 * archived one count for nothing, and a late move to Joined in the stage log moves no month.
 */
describe('One definition of joinings (e2e, T-432)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  let ann: TestUser;
  let bea: TestUser;

  const now = new Date();
  const today = indiaDay(now);
  const monthStart = monthStartOf(today);
  const thisMonth = monthStart.slice(0, 7);
  const monthEnd = addDays(nextMonthStartOf(monthStart), -1);
  const lastMonthEnd = addDays(monthStart, -1);
  const lastMonthStart = monthStartOf(lastMonthEnd);
  const lastMonth = lastMonthStart.slice(0, 7);
  const lastMonthMidDay = addDays(lastMonthStart, 9);
  const lastMonthInstant = new Date(
    indiaDayStart(lastMonthStart).getTime() + 9 * 86_400_000 + 3_600_000,
  );

  const person = (role: Role, label: string, reportsToId: string | null) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function get(user: TestUser, path: string, query = {}) {
    const res = await request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as unknown;
  }

  async function move(user: TestUser, submissionId: string, stage: string) {
    return request(app.getHttpServer())
      .post(`/api/v1/submissions/${submissionId}/move`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ stage });
  }

  /** A live submission of `owner`, with a joining row when `joiningDate` is given. */
  async function submit(
    owner: TestUser,
    options: {
      stage: 'SELECTED' | 'JOINED' | 'DROPPED';
      joiningDate?: string;
      movedToJoinedAt?: Date;
      archived?: boolean;
    },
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
        stage: options.stage,
        archivedAt: options.archived ? now : null,
        ...(options.movedToJoinedAt && {
          stageChanges: {
            create: {
              toStage: 'JOINED',
              changedById: manager.id,
              createdAt: options.movedToJoinedAt,
            },
          },
        }),
        ...(options.joiningDate && {
          joining: {
            create: {
              joiningDate: toDbDate(options.joiningDate),
              createdById: manager.id,
            },
          },
        }),
      },
      select: { id: true },
    });
  }

  /** Ann's joinings in a month as Performance, Reports (Owner and Manager) and her dashboard show them. */
  async function shown(month: string, from: string, to: string) {
    const leaderboard = (await get(boss, '/performance/leaderboard', {
      q: run,
      month,
      pageSize: 100,
    })) as LeaderboardPage;
    const performance = leaderboard.items.find((r) => r.userId === ann.id);
    const reportOf = async (viewer: TestUser) => {
      const body = (await get(viewer, '/reports/RECRUITER', {
        q: run,
        from,
        to,
      })) as ReportResponse;
      const name = body.columns.findIndex((c) => c.key === 'recruiter');
      const joinings = body.columns.findIndex((c) => c.key === 'joinings');
      const row = body.items.find((r) => r.cells[name] === ann.name);
      return row?.cells[joinings];
    };
    return {
      performance: performance?.joinings,
      reportOwner: await reportOf(boss),
      reportManager: await reportOf(manager),
    };
  }

  async function dashboardJoinings(user: TestUser) {
    const body = (await get(user, '/dashboard')) as DashboardResponse;
    return body.tiles.find((t) => t.key === 'joiningsThisMonth')?.value;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await person('BOSS', 'boss', null);
    manager = await person('MANAGER', 'manager', boss.id);
    const tl = await person('TL', 'tl', manager.id);
    ann = await person('RECRUITER', 'ann', tl.id);
    bea = await person('RECRUITER', 'bea', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} Telecaller`,
        openings: 10,
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementId = requirement.id;

    // This month, Ann: two that count. One joined today. One was moved to Joined last month in the
    // stage log (a late click) but its joining date is today, so it counts this month, not last.
    await submit(ann, { stage: 'JOINED', joiningDate: today });
    await submit(ann, {
      stage: 'JOINED',
      joiningDate: today,
      movedToJoinedAt: lastMonthInstant,
    });
    // ... and four that do not: scheduled but still Selected, dropped, Joined with no joining row
    // (made before a date was needed) and Joined but archived.
    await submit(ann, { stage: 'SELECTED', joiningDate: today });
    await submit(ann, { stage: 'DROPPED', joiningDate: today });
    await submit(ann, { stage: 'JOINED', movedToJoinedAt: now });
    await submit(ann, {
      stage: 'JOINED',
      joiningDate: today,
      archived: true,
    });
    // Last month, Ann: one that joined then.
    await submit(ann, { stage: 'JOINED', joiningDate: lastMonthMidDay });
    // Bea: one that joined today, so the leaderboard has someone else in it.
    await submit(bea, { stage: 'JOINED', joiningDate: today });
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joiningChange.deleteMany({ where: { joining: own } });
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

  it('shows the same joinings for the same recruiter-month on Performance, Reports and the dashboard', async () => {
    expect(await shown(thisMonth, monthStart, monthEnd)).toEqual({
      performance: 2,
      reportOwner: 2,
      reportManager: 2,
    });
    expect(await dashboardJoinings(ann)).toBe(2);
    expect(await dashboardJoinings(bea)).toBe(1);
  });

  it('counts a past month from the joining dates on every screen, not from the stage log', async () => {
    // The late-clicked one was moved to Joined last month in the log but is not counted there.
    expect(await shown(lastMonth, lastMonthStart, lastMonthEnd)).toEqual({
      performance: 1,
      reportOwner: 1,
      reportManager: 1,
    });
  });

  it('stops counting a joining that moves out of Joined, and counts it again when it is back', async () => {
    const submission = await submit(ann, {
      stage: 'JOINED',
      joiningDate: today,
    });
    expect(await shown(thisMonth, monthStart, monthEnd)).toMatchObject({
      performance: 3,
      reportOwner: 3,
      reportManager: 3,
    });

    await move(manager, submission.id, 'SELECTED').then((res) =>
      expect(res.status).toBe(200),
    );
    expect(await shown(thisMonth, monthStart, monthEnd)).toEqual({
      performance: 2,
      reportOwner: 2,
      reportManager: 2,
    });
    expect(await dashboardJoinings(ann)).toBe(2);

    const back = await move(manager, submission.id, 'JOINED');
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(await shown(thisMonth, monthStart, monthEnd)).toMatchObject({
      performance: 3,
      reportOwner: 3,
      reportManager: 3,
    });
    expect(await dashboardJoinings(ann)).toBe(3);
  });

  it('refuses a move to Joined without a joining row (400) and leaves the stage and the counts alone', async () => {
    const submission = await submit(ann, { stage: 'SELECTED' });
    const before = await shown(thisMonth, monthStart, monthEnd);
    const res = await move(manager, submission.id, 'JOINED');
    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toBe(
      'Set the joining date first.',
    );
    const row = await prisma.submission.findUniqueOrThrow({
      where: { id: submission.id },
      select: { stage: true, stageChanges: { select: { id: true } } },
    });
    expect(row.stage).toBe('SELECTED');
    expect(row.stageChanges).toHaveLength(0);
    expect(await shown(thisMonth, monthStart, monthEnd)).toEqual(before);

    // Give it a date through the API, and the same move works.
    await request(app.getHttpServer())
      .post('/api/v1/joinings')
      .set('Cookie', await sessionFor(manager))
      .set('X-Requested-With', 'fetch')
      .send({ submissionId: submission.id, joiningDate: today })
      .expect(201);
    expect((await move(manager, submission.id, 'JOINED')).status).toBe(200);
    expect((await shown(thisMonth, monthStart, monthEnd)).performance).toBe(
      (before.performance ?? 0) + 1,
    );
  });
});
