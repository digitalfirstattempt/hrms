import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  indiaDay,
  indiaDayStart,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type { TeamPerformersResponse } from './../src/dashboard/dto/team-performers.response.js';
import type { LeaderboardPage } from './../src/performance/dto/performance.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * The Team Lead dashboard's top and lowest recruiter card (T-781, F-082, D-117). Each case builds
 * its own team lead, so the answers are exact. The card is compared with the Performance
 * leaderboard the same team lead reads: first and last of the ranking.
 */
describe('Team performers (e2e, T-781)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let clientId: string;
  let requirementId: string;

  const now = new Date();
  const monthStart = monthStartOf(indiaDay(now));
  const lastMonthInstant = new Date(
    indiaDayStart(monthStart).getTime() - 3 * 86_400_000,
  );

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
    extra: Record<string, unknown> = {},
  ) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}`, ...extra });

  async function get(user: TestUser, path: string, query = {}) {
    return request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));
  }

  async function performers(user: TestUser): Promise<TeamPerformersResponse> {
    const res = await get(user, '/dashboard/team-performers');
    expect(res.status).toBe(200);
    return res.body as TeamPerformersResponse;
  }

  async function submit(
    owner: TestUser,
    options: { joined?: boolean; createdAt?: Date } = {},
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
        stage: options.joined ? 'JOINED' : 'INTERESTED',
        createdAt: options.createdAt ?? now,
        ...(options.joined && {
          joining: {
            create: {
              joiningDate: toDbDate(indiaDay(now)),
              createdById: boss.id,
            },
          },
        }),
      },
    });
  }

  let boss: TestUser;
  let manager: TestUser;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await person('BOSS', 'boss');
    manager = await person('MANAGER', 'manager', boss.id);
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

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/team-performers')
      .expect(401);
  });

  it('is for team leads only', async () => {
    const tl = await person('TL', 'tl roles', manager.id);
    const recruiter = await person('RECRUITER', 'recruiter roles', tl.id);
    const accounts = await person('ACCOUNTS', 'accounts roles', manager.id);
    for (const user of [boss, manager, recruiter, accounts]) {
      expect((await get(user, '/dashboard/team-performers')).status).toBe(403);
    }
    expect((await get(tl, '/dashboard/team-performers')).status).toBe(200);
  });

  it('shows the top and the lowest of the team, the same as the leaderboard', async () => {
    const tl = await person('TL', 'tl main', manager.id);
    const otherTl = await person('TL', 'tl other', manager.id);
    const ann = await person('RECRUITER', 'ann', tl.id);
    const bea = await person('RECRUITER', 'bea', tl.id);
    const cleo = await person('RECRUITER', 'cleo', tl.id);
    const gone = await person('RECRUITER', 'gone', tl.id, {
      archivedAt: now,
    });
    const outsiderLow = await person('RECRUITER', 'outsider low', otherTl.id);
    const outsiderHigh = await person('RECRUITER', 'outsider high', otherTl.id);
    // Ann: a submission that joined (1 joining, 1 submission). Bea: two submissions. Cleo: none
    // this month, one last month (not counted). Outsiders outscore and trail the whole team.
    await submit(ann, { joined: true });
    await submit(bea);
    await submit(bea);
    await submit(cleo, { createdAt: lastMonthInstant });
    await submit(outsiderHigh, { joined: true });
    await submit(outsiderHigh, { joined: true });
    expect(outsiderLow.id).toBeDefined();
    expect(gone.id).toBeDefined();

    const body = await performers(tl);
    expect(body.teamSize).toBe(3);
    expect(body.month).toBe(indiaDay(now).slice(0, 7));
    expect(body.top).toEqual({
      userId: ann.id,
      name: ann.name,
      submissions: 1,
      joinings: 1,
      tiedWith: 0,
    });
    expect(body.lowest).toEqual({
      userId: cleo.id,
      name: cleo.name,
      submissions: 0,
      joinings: 0,
      tiedWith: 0,
    });
    expect(bea.id).not.toBe(body.top?.userId);

    const board = (await get(tl, '/performance/leaderboard', { pageSize: 100 }))
      .body as LeaderboardPage;
    expect(board.items[0]?.userId).toBe(body.top?.userId);
    expect(board.items[board.items.length - 1]?.userId).toBe(
      body.lowest?.userId,
    );
    const everyone = JSON.stringify(body);
    for (const outsider of [outsiderLow, outsiderHigh, gone]) {
      expect(everyone).not.toContain(outsider.id);
    }
  });

  it('names the alphabetically last of several at the lowest score and counts the rest', async () => {
    const tl = await person('TL', 'tl tied low', manager.id);
    const top = await person('RECRUITER', 'top', tl.id);
    const low1 = await person('RECRUITER', 'low a', tl.id);
    const low2 = await person('RECRUITER', 'low b', tl.id);
    await submit(top);
    await submit(top);
    await submit(low1);
    await submit(low2);

    const body = await performers(tl);
    expect(body.top).toMatchObject({ userId: top.id, tiedWith: 0 });
    expect(body.lowest).toMatchObject({
      userId: low2.id,
      submissions: 1,
      tiedWith: 1,
    });
  });

  it('shows a team of one as the top and no lowest', async () => {
    const tl = await person('TL', 'tl one', manager.id);
    const only = await person('RECRUITER', 'only', tl.id);
    await submit(only);

    const body = await performers(tl);
    expect(body.teamSize).toBe(1);
    expect(body.top).toMatchObject({ userId: only.id, tiedWith: 0 });
    expect(body.lowest).toBeNull();
  });

  it('has no lowest when everybody is level', async () => {
    const tl = await person('TL', 'tl level', manager.id);
    const one = await person('RECRUITER', 'level a', tl.id);
    const two = await person('RECRUITER', 'level b', tl.id);
    await submit(one);
    await submit(two);

    const body = await performers(tl);
    expect(body.top).toMatchObject({ userId: one.id, tiedWith: 1 });
    expect(body.lowest).toBeNull();
  });

  it('has neither side while nobody in the team has any activity', async () => {
    const tl = await person('TL', 'tl quiet', manager.id);
    await person('RECRUITER', 'quiet a', tl.id);
    await person('RECRUITER', 'quiet b', tl.id);

    expect(await performers(tl)).toEqual({
      month: indiaDay(now).slice(0, 7),
      teamSize: 2,
      top: null,
      lowest: null,
    });
  });

  it('answers a team lead with no recruiters', async () => {
    const tl = await person('TL', 'tl empty', manager.id);
    const body = await performers(tl);
    expect(body).toMatchObject({ teamSize: 0, top: null, lowest: null });
  });
});
