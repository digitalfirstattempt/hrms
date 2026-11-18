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

// T-2128 (D-2370 to D-2372): a request carries the status, history shows statuses, the move's interview takes place and interviewer.
describe('Status follow-ups (e2e)', () => {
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

  async function submissionNow(id: string) {
    return prisma.submission.findUniqueOrThrow({
      where: { id },
      select: { stage: true, status: true },
    });
  }

  it('a Recruiter request to drop carries the status, and the approval lands on it', async () => {
    const s = await submitted();
    const wrong = await post(s.recCookie, '/stage-change-requests', {
      submissionId: s.submission.id,
      stage: 'SELECTED',
      status: 'REJECTED',
    });
    expect(wrong.status, JSON.stringify(wrong.body)).toBe(400);
    const asked = await post(s.recCookie, '/stage-change-requests', {
      submissionId: s.submission.id,
      stage: 'DROPPED',
      status: 'NOT_INTERESTED',
      note: 'Took another offer',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body).toMatchObject({
      toStage: 'DROPPED',
      toStatus: 'NOT_INTERESTED',
    });
    await post(
      s.tlCookie,
      `/stage-change-requests/${asked.body.id}/approve`,
    ).expect(200);
    expect(await submissionNow(s.submission.id)).toEqual({
      stage: 'DROPPED',
      status: 'NOT_INTERESTED',
    });
  });

  it('candidate history shows the status before and after each change, a status-only change too', async () => {
    const s = await submitted();
    await move(s.managerCookie, s.submission.id, {
      stage: 'SCREENING',
      status: 'TELEPHONIC_DONE',
    }).expect(200);
    await move(s.managerCookie, s.submission.id, {
      stage: 'INTERVIEW_SCHEDULED',
      status: 'FIRST_ROUND',
    }).expect(200);
    await move(s.managerCookie, s.submission.id, {
      stage: 'INTERVIEW_SCHEDULED',
      status: 'SECOND_ROUND',
    }).expect(200);
    const res = await get(
      s.recCookie,
      `/candidates/${s.submission.candidate.id}/history`,
    ).expect(200);
    const items = (res.body as { items: StageChange[] }).items;
    expect(
      items
        .slice(0, 3)
        .map((c) => [c.fromStage, c.toStage, c.fromStatus, c.toStatus]),
    ).toEqual([
      [
        'INTERVIEW_SCHEDULED',
        'INTERVIEW_SCHEDULED',
        'FIRST_ROUND',
        'SECOND_ROUND',
      ],
      ['SCREENING', 'INTERVIEW_SCHEDULED', 'TELEPHONIC_DONE', 'FIRST_ROUND'],
      ['INTERESTED', 'SCREENING', null, 'TELEPHONIC_DONE'],
    ]);
  });

  it('a move to Proceed for interview books the round with its place and interviewer, which go only with that status', async () => {
    const s = await submitted();
    const stray = await move(s.managerCookie, s.submission.id, {
      stage: 'SCREENING',
      interviewerName: 'Deepa',
    });
    expect(stray.status, JSON.stringify(stray.body)).toBe(400);
    const res = await move(s.managerCookie, s.submission.id, {
      stage: 'INTERVIEW_SCHEDULED',
      status: 'PROCEED_FOR_INTERVIEW',
      interviewAt: '2031-06-02T11:00:00+05:30',
      interviewLocation: '  Office, 2nd floor ',
      interviewerName: 'Deepa',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const round = await prisma.interview.findFirstOrThrow({
      where: { submissionId: s.submission.id },
      select: { round: true, location: true, interviewerName: true },
    });
    expect(round).toEqual({
      round: 1,
      location: 'Office, 2nd floor',
      interviewerName: 'Deepa',
    });
  });
});
