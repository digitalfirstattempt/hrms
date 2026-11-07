import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { DROPOUT_MAX_DAYS, ROLES, type Role, type Stage } from '@fa/shared';
import request from 'supertest';
import type { DropoutsResponse } from './../src/reports/dto/dropouts.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * No-show and dropout analytics (T-842, F-109, D-171). Acceptance: no-show rates with the
 * rescheduling pattern, dropout reasons and the stages candidates leave from, every number inside
 * the caller's data scope. All rows sit in March 2020, a window nothing else writes to, so the
 * Owner's numbers are exact.
 */
describe('No-show and dropout analytics (e2e, T-842)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const FROM = '2020-03-01';
  const TO = '2020-03-31';
  const IN = new Date('2020-03-10T05:00:00Z');
  const OUT = new Date('2020-05-10T05:00:00Z');
  const candidateIds: string[] = [];
  const submissionIds: string[] = [];
  const interviewIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const reasonIds: string[] = [];

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager a', boss.id);
    const otherManager = await person('MANAGER', 'manager b', boss.id);
    const tl = await person('TL', 'tl a', manager.id);
    const otherTl = await person('TL', 'tl b', otherManager.id);
    const recruiter = await person('RECRUITER', 'recruiter a', tl.id);
    const otherRecruiter = await person('RECRUITER', 'recruiter b', otherTl.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      recruiter,
      otherRecruiter,
      accounts,
    };
  }

  async function job(label: string, managerId: string) {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Deepa ${run} ${label}`,
        createdById: managerId,
      },
      select: { id: true },
    });
    requirementIds.push(requirement.id);
    return requirement.id;
  }

  async function reason(label: string) {
    const created = await prisma.rejectionReason.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        label: `Deepa ${run} ${label}`,
        vendorFeedback: 'Not a fit.',
      },
      select: { id: true },
    });
    reasonIds.push(created.id);
    return created.id;
  }

  /** A submission and its stage-move log: each `drops` entry is a move to Dropped from that stage. */
  async function submit(
    owner: TestUser,
    requirementId: string,
    stage: Stage,
    drops: { from: Stage; at: Date }[] = [],
    rejectionReasonId: string | null = null,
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
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage,
        rejectionReasonId,
      },
      select: { id: true },
    });
    submissionIds.push(submission.id);
    for (const drop of drops) {
      await prisma.submissionStageChange.create({
        data: {
          submissionId: submission.id,
          fromStage: drop.from,
          toStage: 'DROPPED',
          changedById: owner.id,
          createdAt: drop.at,
        },
      });
    }
    return submission.id;
  }

  /** An interview, and one log row per `moves` entry: a time move, or a status-only change when `sameTime`. */
  async function interview(
    submissionId: string,
    round: number,
    status: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED',
    changes: { sameTime?: boolean }[] = [],
    scheduledAt = IN,
  ) {
    const created = await prisma.interview.create({
      data: {
        submissionId,
        round,
        status,
        scheduledAt,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    interviewIds.push(created.id);
    for (const change of changes) {
      await prisma.interviewChange.create({
        data: {
          interviewId: created.id,
          fromScheduledAt: change.sameTime
            ? scheduledAt
            : new Date(scheduledAt.getTime() - 86_400_000),
          toScheduledAt: scheduledAt,
          fromStatus: 'SCHEDULED',
          toStatus: status,
          changedById: fx.boss.id,
        },
      });
    }
  }

  async function data() {
    const jobA = await job('Textiles', fx.manager.id);
    const jobB = await job('Mills', fx.otherManager.id);
    const screening = await reason('a skills');
    const pay = await reason('b pay');

    // Dropped twice in the window (latest wins: from Screening) with a reason.
    const a1 = await submit(
      fx.recruiter,
      jobA,
      'DROPPED',
      [
        { from: 'CV_SUBMITTED', at: new Date('2020-03-05T05:00:00Z') },
        { from: 'SCREENING', at: IN },
      ],
      screening,
    );
    const a2 = await submit(fx.recruiter, jobA, 'DROPPED', [
      { from: 'INTERVIEW_SCHEDULED', at: IN },
    ]);
    // Dropped in the window and brought back: not a drop. Dropped outside it: not in this window.
    await submit(fx.recruiter, jobA, 'INTERESTED', [
      { from: 'SCREENING', at: IN },
    ]);
    await submit(
      fx.recruiter,
      jobA,
      'DROPPED',
      [{ from: 'SCREENING', at: OUT }],
      screening,
    );
    const b1 = await submit(
      fx.otherRecruiter,
      jobB,
      'DROPPED',
      [{ from: 'INTERESTED', at: IN }],
      pay,
    );

    await interview(a1, 1, 'NO_SHOW', [{}]);
    await interview(a1, 1, 'COMPLETED', [{ sameTime: true }]);
    await interview(a1, 2, 'COMPLETED', [{}, {}]);
    await interview(a1, 1, 'CANCELLED');
    await interview(a2, 1, 'COMPLETED');
    await interview(b1, 1, 'NO_SHOW');
    // Outside the window.
    await interview(a2, 1, 'NO_SHOW', [], OUT);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
    await data();
  });

  afterAll(async () => {
    await prisma.interviewChange.deleteMany({
      where: { interviewId: { in: interviewIds } },
    });
    await prisma.interview.deleteMany({ where: { id: { in: interviewIds } } });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: submissionIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: submissionIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.rejectionReason.deleteMany({
      where: { id: { in: reasonIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function dropouts(
    user: TestUser,
    query: Record<string, string> = { from: FROM, to: TO },
    status = 200,
  ) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/dropouts')
      .query(query)
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as DropoutsResponse;
  }

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/reports/dropouts')
      .expect(401);
  });

  it('Accounts and Recruiter are refused', async () => {
    await dropouts(fx.accounts, undefined, 403);
    await dropouts(fx.recruiter, undefined, 403);
  });

  it('Owner: no-show rates, the rescheduling pattern, reasons and leakage', async () => {
    const body = await dropouts(fx.boss);
    expect(body).toMatchObject({ from: FROM, to: TO });
    expect(body.noShows).toEqual({
      decided: 5,
      noShows: 2,
      noShowPercent: 40,
      cancelled: 1,
      rescheduledDecided: 2,
      rescheduledNoShows: 1,
      rescheduledNoShowPercent: 50,
      notRescheduledNoShowPercent: 33.3,
      notRescheduledDecided: 3,
      movesPerRescheduled: 1.5,
      rounds: [
        { round: 1, decided: 4, noShows: 2, noShowPercent: 50 },
        { round: 2, decided: 1, noShows: 0, noShowPercent: 0 },
      ],
    });
    expect(body.dropped).toBe(3);
    expect(body.reasons.map((r) => [r.label, r.count, r.percent])).toEqual([
      [`Deepa ${run} a skills`, 1, 33.3],
      [`Deepa ${run} b pay`, 1, 33.3],
      [null, 1, 33.3],
    ]);
    expect(body.reasons[2]?.reasonId).toBeNull();
    expect(body.leakage).toEqual([
      { stage: 'INTERESTED', count: 1, percent: 33.3 },
      { stage: 'SCREENING', count: 1, percent: 33.3 },
      { stage: 'INTERVIEW_SCHEDULED', count: 1, percent: 33.3 },
    ]);
  });

  it('Manager and Team Lead: only their own clients and team', async () => {
    for (const user of [fx.manager, fx.tl]) {
      const body = await dropouts(user);
      expect(body.noShows).toMatchObject({
        decided: 4,
        noShows: 1,
        noShowPercent: 25,
        notRescheduledDecided: 2,
        rescheduledDecided: 2,
        rescheduledNoShows: 1,
        notRescheduledNoShowPercent: 0,
      });
      expect(body.dropped).toBe(2);
      expect(body.reasons.map((r) => r.label)).toEqual([
        `Deepa ${run} a skills`,
        null,
      ]);
      expect(body.leakage.map((l) => l.stage)).toEqual([
        'SCREENING',
        'INTERVIEW_SCHEDULED',
      ]);
    }
    const other = await dropouts(fx.otherTl);
    expect(other.noShows).toMatchObject({
      decided: 1,
      noShows: 1,
      noShowPercent: 100,
      rescheduledDecided: 0,
      rescheduledNoShowPercent: null,
      movesPerRescheduled: null,
    });
    expect(other.dropped).toBe(1);
    expect(other.reasons.map((r) => r.label)).toEqual([`Deepa ${run} b pay`]);
  });

  it('an empty window answers zeros and no rates', async () => {
    const body = await dropouts(fx.boss, {
      from: '2020-01-01',
      to: '2020-01-31',
    });
    expect(body.noShows).toMatchObject({
      decided: 0,
      noShowPercent: null,
      rounds: [],
    });
    expect(body).toMatchObject({ dropped: 0, reasons: [], leakage: [] });
  });

  it('refuses a backwards or too long window and a bad date', async () => {
    await dropouts(fx.boss, { from: TO, to: FROM }, 400);
    await dropouts(fx.boss, { from: '2018-01-01', to: '2020-03-31' }, 400);
    await dropouts(fx.boss, { from: '2020-02-30' }, 400);
    const edge = await dropouts(
      fx.boss,
      { from: '2019-04-01', to: '2020-03-31' },
      200,
    );
    expect(edge.from).toBe('2019-04-01');
    expect(DROPOUT_MAX_DAYS).toBe(366);
  });

  it('counts by India day: the first and last second of the window are in, a second outside is out', async () => {
    const q = { from: '2021-06-01', to: '2021-06-30' };
    const jobE = await job('Edge', fx.manager.id);
    const sub = await submit(fx.recruiter, jobE, 'INTERESTED');
    const at = (iso: string) => new Date(iso);
    await interview(sub, 1, 'NO_SHOW', [], at('2021-05-31T18:30:00Z'));
    await interview(sub, 1, 'COMPLETED', [], at('2021-05-31T18:29:59Z'));
    await interview(sub, 1, 'COMPLETED', [], at('2021-06-30T18:29:59Z'));
    await interview(sub, 1, 'NO_SHOW', [], at('2021-06-30T18:30:00Z'));
    // Cancelled counts as cancelled only, even when its log has a time move.
    await interview(sub, 1, 'CANCELLED', [{}], at('2021-06-10T05:00:00Z'));
    const reasonId = await reason('edge');
    await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'SCREENING', at: at('2021-05-31T18:30:00Z') },
    ]);
    await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'SCREENING', at: at('2021-05-31T18:29:59Z') },
    ]);
    await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'CV_SUBMITTED', at: at('2021-06-30T18:29:59Z') },
    ]);
    await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'CV_SUBMITTED', at: at('2021-06-30T18:30:00Z') },
    ]);
    // Dropped in January, brought back and dropped again in June: a June drop only, from June's stage.
    await submit(
      fx.recruiter,
      jobE,
      'DROPPED',
      [
        { from: 'SCREENING', at: at('2021-01-15T05:00:00Z') },
        { from: 'INTERESTED', at: at('2021-06-15T05:00:00Z') },
      ],
      reasonId,
    );
    // Archived submission, archived candidate and archived job: none of their rows count.
    const archivedSub = await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'SCREENING', at: at('2021-06-12T05:00:00Z') },
    ]);
    await interview(archivedSub, 1, 'NO_SHOW', [], at('2021-06-12T05:00:00Z'));
    await prisma.submission.update({
      where: { id: archivedSub },
      data: { archivedAt: new Date() },
    });
    const archivedCand = await submit(fx.recruiter, jobE, 'DROPPED', [
      { from: 'SCREENING', at: at('2021-06-12T05:00:00Z') },
    ]);
    await interview(archivedCand, 1, 'NO_SHOW', [], at('2021-06-12T05:00:00Z'));
    const { candidateId } = await prisma.submission.findUniqueOrThrow({
      where: { id: archivedCand },
      select: { candidateId: true },
    });
    await prisma.candidate.update({
      where: { id: candidateId },
      data: { archivedAt: new Date() },
    });
    const jobArchived = await job('Archived', fx.manager.id);
    const archivedJobSub = await submit(fx.recruiter, jobArchived, 'DROPPED', [
      { from: 'SCREENING', at: at('2021-06-12T05:00:00Z') },
    ]);
    await interview(
      archivedJobSub,
      1,
      'NO_SHOW',
      [],
      at('2021-06-12T05:00:00Z'),
    );
    await prisma.requirement.update({
      where: { id: jobArchived },
      data: { archivedAt: new Date() },
    });

    const body = await dropouts(fx.boss, q);
    expect(body.noShows).toMatchObject({
      decided: 2,
      noShows: 1,
      noShowPercent: 50,
      cancelled: 1,
      rescheduledDecided: 0,
      notRescheduledDecided: 2,
    });
    expect(body.dropped).toBe(3);
    expect(body.leakage).toEqual([
      { stage: 'INTERESTED', count: 1, percent: 33.3 },
      { stage: 'CV_SUBMITTED', count: 1, percent: 33.3 },
      { stage: 'SCREENING', count: 1, percent: 33.3 },
    ]);
    expect(body.reasons.find((r) => r.reasonId === reasonId)?.count).toBe(1);
    // The January window does not count the candidate whose latest drop is in June.
    const january = await dropouts(fx.boss, {
      from: '2021-01-01',
      to: '2021-01-31',
    });
    expect(january.dropped).toBe(0);
  });
});
