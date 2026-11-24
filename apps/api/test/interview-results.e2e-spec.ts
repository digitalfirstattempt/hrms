import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage, type SubmissionStatus } from '@fa/shared';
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

// T-2059 (D-2282): interview results move the candidate; every result but Selected needs a reason.
describe('Interview results (e2e)', () => {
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
    const tlCookie = await sessionFor(tl);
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
      tlCookie,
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
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine } },
    });
    await prisma.stageChangeRequest.deleteMany({ where: { submission: mine } });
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

  function patch(cookie: string, path: string, body: object) {
    return http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  /** A submission with round 1 scheduled by its recruiter. */
  async function scheduled() {
    const s = await submitted();
    const res = await post(s.recCookie, '/interviews', {
      submissionId: s.submission.id,
      scheduledAt: '2031-05-06T11:00:00+05:30',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { ...s, interviewId: res.body.id as string };
  }

  async function submissionNow(id: string) {
    return prisma.submission.findUniqueOrThrow({
      where: { id },
      select: { stage: true, status: true },
    });
  }

  it('records Selected with no reason: the round completes and the candidate moves to Selected, logged', async () => {
    const s = await scheduled();
    const res = await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      result: 'SELECTED',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: 'COMPLETED', result: 'SELECTED' });
    expect(await submissionNow(s.submission.id)).toEqual({
      stage: 'SELECTED',
      status: null,
    });
    expect(await lastChange(s.managerCookie, s.submission.id)).toMatchObject({
      fromStage: 'INTERVIEW_SCHEDULED',
      toStage: 'SELECTED',
      note: 'Round 1: Selected',
    });
    const changes = await get(
      s.managerCookie,
      `/interviews/${s.interviewId}/changes`,
    ).expect(200);
    expect(changes.body.items[0]).toMatchObject({
      fromStatus: 'SCHEDULED',
      toStatus: 'COMPLETED',
      result: 'SELECTED',
    });
  });

  it.each([
    ['REJECTED', 'DROPPED', 'REJECTED'],
    ['NOT_INTERESTED', 'DROPPED', 'NOT_INTERESTED'],
    ['HOLD', 'INTERVIEW_COMPLETED', 'SELECTED_HOLD'],
  ] as const)(
    'refuses %s without a reason and records it with one',
    async (result, stage, status) => {
      const s = await scheduled();
      const bare = await patch(
        s.managerCookie,
        `/interviews/${s.interviewId}`,
        { result },
      );
      expect(bare.status).toBe(400);
      expect(bare.body.message).toMatch(/reason for this result/);
      expect(await submissionNow(s.submission.id)).toEqual({
        stage: 'INTERVIEW_SCHEDULED',
        status: null,
      });
      const res = await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
        result,
        note: 'Salary too low for Deepa',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ status: 'COMPLETED', result });
      expect(await submissionNow(s.submission.id)).toEqual({ stage, status });
      expect(await lastChange(s.managerCookie, s.submission.id)).toMatchObject({
        toStage: stage,
        toStatus: status,
      });
    },
  );

  it('refuses a result with another status or with a new time', async () => {
    const s = await scheduled();
    await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      result: 'SELECTED',
      status: 'CANCELLED',
      note: 'x',
    }).expect(400);
    await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      result: 'SELECTED',
      scheduledAt: '2031-05-07T11:00:00+05:30',
      rescheduleSide: 'CLIENT',
      note: 'x',
    }).expect(400);
    await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      result: 'MAYBE',
    }).expect(400);
  });

  it('turns a Recruiter result that drops or selects into a stage-change request with the status, and lets them put a candidate on hold', async () => {
    const s = await scheduled();
    // T-2128 (D-2371): the round completes and the move waits for the Team Lead.
    const drop = await patch(s.recCookie, `/interviews/${s.interviewId}`, {
      result: 'REJECTED',
      note: 'Not a fit',
    });
    expect(drop.status, JSON.stringify(drop.body)).toBe(200);
    expect(drop.body).toMatchObject({
      status: 'COMPLETED',
      result: 'REJECTED',
    });
    expect(await submissionNow(s.submission.id)).toEqual({
      stage: 'INTERVIEW_SCHEDULED',
      status: null,
    });
    const asked = await prisma.stageChangeRequest.findFirstOrThrow({
      where: { submissionId: s.submission.id, status: 'PENDING' },
      select: {
        id: true,
        fromStage: true,
        toStage: true,
        toStatus: true,
        statusChanges: { select: { note: true } },
      },
    });
    expect(asked).toMatchObject({
      fromStage: 'INTERVIEW_SCHEDULED',
      toStage: 'DROPPED',
      toStatus: 'REJECTED',
      statusChanges: [{ note: 'Round 1: Rejected. Not a fit' }],
    });
    // A second dropping result while the first waits is 409, and changes nothing.
    const again = await patch(s.recCookie, `/interviews/${s.interviewId}`, {
      result: 'NOT_INTERESTED',
      note: 'Changed mind',
    });
    expect(again.status, JSON.stringify(again.body)).toBe(409);
    expect(
      (
        await prisma.interview.findUniqueOrThrow({
          where: { id: s.interviewId },
          select: { result: true },
        })
      ).result,
    ).toBe('REJECTED');
    // The Team Lead approves: the candidate lands on Dropped with the status.
    await post(s.tlCookie, `/stage-change-requests/${asked.id}/approve`).expect(
      200,
    );
    expect(await submissionNow(s.submission.id)).toEqual({
      stage: 'DROPPED',
      status: 'REJECTED',
    });

    const held = await scheduled();
    await patch(held.recCookie, `/interviews/${held.interviewId}`, {
      result: 'HOLD',
      note: 'Client wants to see more',
    }).expect(200);
    expect(await submissionNow(held.submission.id)).toEqual({
      stage: 'INTERVIEW_COMPLETED',
      status: 'SELECTED_HOLD',
    });
  });

  it('clears the result when the round goes back to scheduled, and keeps the D-2180 reason for a plain Completed', async () => {
    const s = await scheduled();
    await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      status: 'COMPLETED',
    }).expect(400);
    await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      result: 'HOLD',
      note: 'Waiting on the client',
    }).expect(200);
    const back = await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
      status: 'SCHEDULED',
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body).toMatchObject({ status: 'SCHEDULED', result: null });
  });

  describe('result filter and Pending (T-2332, FLOW-033 and FLOW-034)', () => {
    const ids = async (cookie: string, result?: string) => {
      const res = await get(
        cookie,
        `/interviews${result ? `?result=${result}` : ''}`,
      ).expect(200);
      return (res.body.items as { id: string; pending: boolean }[]).map(
        (i) => i.id,
      );
    };

    it.each(['SELECTED', 'REJECTED', 'NOT_INTERESTED', 'HOLD'] as const)(
      'lists a round with result %s under that filter only',
      async (result) => {
        const s = await scheduled();
        await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
          result,
          note: 'Salary too low for Deepa',
        }).expect(200);
        expect(await ids(s.managerCookie, result)).toEqual([s.interviewId]);
        for (const other of [
          'SELECTED',
          'REJECTED',
          'NOT_INTERESTED',
          'HOLD',
          'PENDING',
        ].filter((r) => r !== result)) {
          expect(await ids(s.managerCookie, other)).toEqual([]);
        }
        expect(await ids(s.managerCookie)).toEqual([s.interviewId]);
      },
    );

    it('shows a past scheduled round with no result as Pending, and a future or finished one not', async () => {
      const s = await scheduled();
      // Booked ahead: not pending.
      expect(await ids(s.managerCookie, 'PENDING')).toEqual([]);
      const before = await get(
        s.managerCookie,
        `/interviews/${s.interviewId}`,
      ).expect(200);
      expect(before.body.pending).toBe(false);
      await prisma.interview.update({
        where: { id: s.interviewId },
        data: { scheduledAt: new Date(Date.now() - 24 * 3600 * 1000) },
      });
      expect(await ids(s.managerCookie, 'PENDING')).toEqual([s.interviewId]);
      const after = await get(
        s.managerCookie,
        `/interviews/${s.interviewId}`,
      ).expect(200);
      expect(after.body.pending).toBe(true);
      await patch(s.managerCookie, `/interviews/${s.interviewId}`, {
        result: 'SELECTED',
      }).expect(200);
      expect(await ids(s.managerCookie, 'PENDING')).toEqual([]);
    });

    it('refuses an unknown result (400)', async () => {
      const s = await scheduled();
      await get(s.managerCookie, '/interviews?result=MAYBE').expect(400);
    });
  });
});
