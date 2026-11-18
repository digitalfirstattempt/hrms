import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  ROLES,
  SUBMISSION_STATUSES,
  SUBMISSION_STATUS_STAGE,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

type Submission = {
  id: string;
  stage: Stage;
  status: SubmissionStatus | null;
  candidate: { id: string };
};
type StageChange = {
  fromStage: Stage | null;
  toStage: Stage;
  fromStatus: SubmissionStatus | null;
  toStatus: SubmissionStatus | null;
  note: string | null;
};

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-1904 (D-2280): a status within a stage; T-2058 (D-2281): Proceed for interview books the round.
describe('Submission statuses (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  function get(cookie: string, path: string) {
    return http().get(`/api/v1${path}`).set('Cookie', cookie);
  }

  function post(cookie: string, path: string, body: object = {}) {
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  /** A Manager's client and job, the Manager's TL and recruiter, and the recruiter's candidate put forward. */
  async function submitted() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Foods`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Cook ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
      select: { id: true },
    });
    const managerCookie = await sessionFor(manager);
    const recCookie = await sessionFor(rec);
    const cand = await post(recCookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
    });
    expect(cand.status, JSON.stringify(cand.body)).toBe(201);
    await logInterested(prisma, cand.body.id);
    const res = await post(recCookie, '/submissions', {
      candidateId: cand.body.id,
      requirementId: requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return {
      managerCookie,
      recCookie,
      submission: res.body as Submission,
    };
  }

  function move(cookie: string, id: string, body: object) {
    return post(cookie, `/submissions/${id}/move`, body);
  }

  async function lastChange(cookie: string, id: string) {
    const res = await get(cookie, `/submissions/${id}/stage-changes`).expect(
      200,
    );
    return (res.body as { items: StageChange[] }).items[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.interviewChange.deleteMany({
      where: { interview: { submission: mine } },
    });
    await prisma.interview.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('status within a stage (T-1904)', () => {
    it.each(SUBMISSION_STATUSES.filter((s) => s !== 'PROCEED_FOR_INTERVIEW'))(
      'reaches %s through a move to its stage, logged',
      async (status) => {
        const s = await submitted();
        const stage = SUBMISSION_STATUS_STAGE[status];
        const res = await move(s.managerCookie, s.submission.id, {
          stage,
          status,
          note: 'Deepa called',
        });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body).toMatchObject({ stage, status });
        expect(
          await lastChange(s.managerCookie, s.submission.id),
        ).toMatchObject({
          fromStage: 'INTERESTED',
          toStage: stage,
          fromStatus: null,
          toStatus: status,
          note: 'Deepa called',
        });
      },
    );

    it('refuses a status of another stage', async () => {
      const s = await submitted();
      const res = await move(s.managerCookie, s.submission.id, {
        stage: 'SCREENING',
        status: 'REJECTED',
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/belongs to another stage/);
    });

    it('refuses an unknown status', async () => {
      const s = await submitted();
      const res = await move(s.managerCookie, s.submission.id, {
        stage: 'SCREENING',
        status: 'SHORTLISTED',
      });
      expect(res.status).toBe(400);
    });

    it('changes only the status within the stage, logged, and refuses a change that changes nothing', async () => {
      const s = await submitted();
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'FIRST_ROUND',
      }).expect(200);
      const res = await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'SECOND_ROUND',
        note: 'Cleared round 1',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        stage: 'INTERVIEW_SCHEDULED',
        status: 'SECOND_ROUND',
      });
      expect(await lastChange(s.recCookie, s.submission.id)).toMatchObject({
        fromStage: 'INTERVIEW_SCHEDULED',
        toStage: 'INTERVIEW_SCHEDULED',
        fromStatus: 'FIRST_ROUND',
        toStatus: 'SECOND_ROUND',
      });
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'SECOND_ROUND',
      }).expect(400);
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
      }).expect(400);
    });

    it('lets a Recruiter change the status of a dropped candidate without a request, keeping the drop reason', async () => {
      const s = await submitted();
      await move(s.managerCookie, s.submission.id, {
        stage: 'DROPPED',
        status: 'REJECTED',
      }).expect(200);
      const res = await move(s.recCookie, s.submission.id, {
        stage: 'DROPPED',
        status: 'NOT_INTERESTED',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.status).toBe('NOT_INTERESTED');
    });

    it('clears the status on a move that names none', async () => {
      const s = await submitted();
      await move(s.managerCookie, s.submission.id, {
        stage: 'SCREENING',
        status: 'TELEPHONIC_DONE',
      }).expect(200);
      const res = await move(s.managerCookie, s.submission.id, {
        stage: 'CV_SUBMITTED',
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBeNull();
    });

    it('filters the pipeline and the candidate list by status', async () => {
      const s = await submitted();
      await move(s.managerCookie, s.submission.id, {
        stage: 'INTERVIEW_COMPLETED',
        status: 'SELECTED_HOLD',
      }).expect(200);
      const board = await get(
        s.managerCookie,
        '/submissions?status=SELECTED_HOLD&pageSize=100',
      ).expect(200);
      const ids = (board.body.items as Submission[]).map((i) => i.id);
      expect(ids).toContain(s.submission.id);
      const other = await get(
        s.managerCookie,
        '/submissions?status=FIRST_ROUND&pageSize=100',
      ).expect(200);
      expect((other.body.items as Submission[]).map((i) => i.id)).not.toContain(
        s.submission.id,
      );
      const people = await get(
        s.managerCookie,
        '/candidates?status=SELECTED_HOLD&pageSize=100',
      ).expect(200);
      expect(
        (people.body.items as { id: string }[]).map((c) => c.id),
      ).toContain(s.submission.candidate.id);
      await get(s.managerCookie, '/submissions?status=NOPE').expect(400);
    });
  });

  describe('Proceed for interview books the round (T-2058)', () => {
    const at = '2031-03-04T11:00:00+05:30';

    it('refuses Proceed for interview without the interview time, and a time with any other status', async () => {
      const s = await submitted();
      const none = await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
      });
      expect(none.status).toBe(400);
      expect(none.body.message).toMatch(/interview date and time/);
      const stray = await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'FIRST_ROUND',
        interviewAt: at,
      });
      expect(stray.status).toBe(400);
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: '2031-03-04T11:00:00',
      }).expect(400);
      expect(
        await prisma.interview.count({
          where: { submissionId: s.submission.id },
        }),
      ).toBe(0);
      const row = await prisma.submission.findUniqueOrThrow({
        where: { id: s.submission.id },
        select: { stage: true, status: true },
      });
      expect(row).toEqual({ stage: 'INTERESTED', status: null });
    });

    it('creates exactly one interview with the move, at the given time, with one stage-log row', async () => {
      const s = await submitted();
      const res = await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: at,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
      });
      const interviews = await prisma.interview.findMany({
        where: { submissionId: s.submission.id },
        select: {
          round: true,
          scheduledAt: true,
          status: true,
          _count: { select: { changes: true } },
        },
      });
      expect(interviews).toEqual([
        {
          round: 1,
          scheduledAt: new Date(at),
          status: 'SCHEDULED',
          _count: { changes: 1 },
        },
      ]);
      expect(
        await prisma.submissionStageChange.count({
          where: { submissionId: s.submission.id },
        }),
      ).toBe(2);
    });

    it('books the next round when the candidate is already in an interview stage', async () => {
      const s = await submitted();
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: at,
      }).expect(200);
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'FIRST_ROUND',
      }).expect(200);
      await move(s.recCookie, s.submission.id, {
        stage: 'INTERVIEW_SCHEDULED',
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: '2031-03-08T11:00:00+05:30',
      }).expect(200);
      const rounds = await prisma.interview.findMany({
        where: { submissionId: s.submission.id },
        select: { round: true },
        orderBy: { round: 'asc' },
      });
      expect(rounds.map((r) => r.round)).toEqual([1, 2]);
    });
  });
});
