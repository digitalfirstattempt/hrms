import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ACTIVITY_FEED_SIZE, ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import type { ActivityFeedResponse } from './../src/dashboard/dto/activity.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * The "Live activity" feed (T-792, F-016). Each Manager here owns their own client, so their feed is exact: only the
 * events on that client's submissions, newest first, cut to the feed size. The Owner reads the shared database, so the
 * Owner's feed is checked for scope and order, not for exact content.
 */
describe('Dashboard activity feed (e2e, T-792)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let recruiter: TestUser;

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function feed(user: TestUser): Promise<ActivityFeedResponse> {
    const res = await request(app.getHttpServer())
      .get('/api/v1/dashboard/activity')
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as ActivityFeedResponse;
  }

  /** A client of `managerId` with one open requirement. */
  async function lane(managerId: string, label: string) {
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
        title: `Deepa ${run} ${label} Telecaller`,
        openings: 5,
        createdById: managerId,
      },
      select: { id: true, title: true },
    });
    requirementIds.push(requirement.id);
    return requirement;
  }

  /** A candidate put forward for `requirementId`, with the first stage-log row a real submission has. */
  async function submission(requirementId: string, label: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: recruiter.id,
      },
      select: { id: true, name: true },
    });
    candidateIds.push(candidate.id);
    const row = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: recruiter.id,
        stageChanges: {
          create: {
            fromStage: null,
            toStage: 'INTERESTED',
            changedById: recruiter.id,
          },
        },
      },
      select: { id: true },
    });
    return { candidate, id: row.id };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await person('BOSS', 'boss');
    manager = await person('MANAGER', 'manager', boss.id);
    otherManager = await person('MANAGER', 'other manager', boss.id);
    recruiter = await person('RECRUITER', 'recruiter', manager.id);
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.offerLetter.deleteMany({ where: own });
    await prisma.joining.deleteMany({ where: own });
    await prisma.interview.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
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

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/activity')
      .expect(401);
  });

  it('is for the Owner and Managers only', async () => {
    const tl = await person('TL', 'tl', manager.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    for (const user of [tl, recruiter, accounts]) {
      await request(app.getHttpServer())
        .get('/api/v1/dashboard/activity')
        .set('Cookie', await sessionFor(user))
        .expect(403);
    }
    await feed(boss);
    await feed(manager);
  });

  it('shows an empty feed to a Manager with nothing on their clients', async () => {
    const lonely = await person('MANAGER', 'lonely manager', boss.id);
    expect((await feed(lonely)).items).toEqual([]);
  });

  it('lists one event per kind within 30 seconds, for the Manager of the client only', async () => {
    const req = await lane(manager.id, 'Mine');
    const { candidate, id } = await submission(req.id, 'main');
    const archived = await submission(req.id, 'archived');
    await prisma.submission.update({
      where: { id: archived.id },
      data: { archivedAt: new Date() },
    });
    // A stage move through the API, the way a recruiter makes one.
    await request(app.getHttpServer())
      .post(`/api/v1/submissions/${id}/move`)
      .set('Cookie', await sessionFor(recruiter))
      .set('X-Requested-With', 'e2e')
      .send({ stage: 'SCREENING' })
      .expect(200);
    await prisma.interview.create({
      data: {
        submissionId: id,
        scheduledAt: new Date(Date.now() + 86_400_000),
        createdById: manager.id,
      },
    });
    await prisma.joining.create({
      data: {
        submissionId: id,
        joiningDate: toDbDate(indiaDay(new Date())),
        createdById: manager.id,
      },
    });
    await prisma.offerLetter.create({
      data: {
        submissionId: id,
        version: 1,
        joiningDate: toDbDate(indiaDay(new Date())),
        designation: 'Telecaller',
        annualCtcPaise: 30_000_000,
        body: 'Offer',
        candidateName: candidate.name,
        clientName: 'Client',
        jobTitle: req.title,
        createdById: manager.id,
      },
    });

    const mine = (await feed(manager)).items.filter(
      (e) => e.candidateId === candidate.id,
    );
    const kinds = mine.map((e) => e.kind).sort();
    expect(kinds).toEqual(
      [
        'CANDIDATE_ADDED',
        'INTERVIEW_SCHEDULED',
        'JOINING_SCHEDULED',
        'OFFER_LETTER_PREPARED',
        'STAGE_MOVED',
        'SUBMISSION_CREATED',
      ].sort(),
    );
    const move = mine.find((e) => e.kind === 'STAGE_MOVED');
    expect(move).toMatchObject({
      actorName: recruiter.name,
      candidateName: candidate.name,
      requirementTitle: req.title,
      fromStage: 'INTERESTED',
      toStage: 'SCREENING',
    });
    expect(Date.now() - new Date(move!.at).getTime()).toBeLessThan(30_000);
    const added = mine.find((e) => e.kind === 'CANDIDATE_ADDED');
    expect(added).toMatchObject({
      actorName: recruiter.name,
      requirementTitle: null,
    });

    // Nothing of the archived submission's candidate leaks in, and the other Manager sees none of it.
    const all = (await feed(manager)).items;
    expect(
      all.some(
        (e) =>
          e.candidateId === archived.candidate.id &&
          e.kind !== 'CANDIDATE_ADDED',
      ),
    ).toBe(false);
    const theirs = (await feed(otherManager)).items;
    expect(theirs.some((e) => e.candidateId === candidate.id)).toBe(false);
  });

  it('keeps the newest events only, newest first', async () => {
    const busy = await person('MANAGER', 'busy manager', boss.id);
    const req = await lane(busy.id, 'Busy');
    const { id } = await submission(req.id, 'busy');
    const base = Date.now() - 3_600_000;
    for (let i = 0; i < ACTIVITY_FEED_SIZE + 2; i += 1) {
      await prisma.interview.create({
        data: {
          submissionId: id,
          round: i + 1,
          scheduledAt: new Date(base + 86_400_000),
          createdById: busy.id,
          createdAt: new Date(base + i * 1000),
        },
      });
    }
    const { items } = await feed(busy);
    expect(items).toHaveLength(ACTIVITY_FEED_SIZE);
    const times = items.map((e) => e.at);
    expect(times).toEqual([...times].sort().reverse());
    // The two oldest interviews are the ones cut.
    const interviews = items.filter((e) => e.kind === 'INTERVIEW_SCHEDULED');
    expect(
      interviews.every((e) => new Date(e.at).getTime() >= base + 2000),
    ).toBe(true);
  });

  it("shows the Owner events from every Manager's clients, newest first and no more than the feed size", async () => {
    const req = await lane(otherManager.id, 'Other');
    const { candidate } = await submission(req.id, 'other');
    const body = await feed(boss);
    expect(body.items.length).toBeLessThanOrEqual(ACTIVITY_FEED_SIZE);
    const times = body.items.map((e) => e.at);
    expect(times).toEqual([...times].sort().reverse());
    // Specs run in parallel on one database: ours is there unless twenty newer events pushed it out.
    const newest = Math.min(...body.items.map((e) => new Date(e.at).getTime()));
    const ours = body.items.find((e) => e.candidateId === candidate.id);
    expect(
      ours !== undefined ||
        (body.items.length === ACTIVITY_FEED_SIZE &&
          newest >= Date.now() - 60_000),
    ).toBe(true);
  });
});
