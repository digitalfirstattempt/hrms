import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

type Job = {
  id: string;
  status: string;
  openings: number;
  filledRule: string;
  autoReopen: boolean;
  autoStatus: boolean;
  joinedCount: number;
};

// T-887 (D-162): a job whose openings are filled goes on hold or closes by its rule and opens again when it
// is no longer filled, with a notice to the people on it.
describe('Job auto-close and reopen (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const send = async (
    method: 'post' | 'patch',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    return { boss, manager, tl, recruiter, clientId: client.id };
  }

  async function job(
    o: Awaited<ReturnType<typeof org>>,
    body: object,
  ): Promise<Job> {
    const res = await send('post', o.manager, '/requirements', {
      clientId: o.clientId,
      title: `Telecaller ${randomUUID().slice(0, 8)}`,
      openings: 2,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await prisma.requirementAssignment.create({
      data: {
        requirementId: res.body.id,
        userId: o.recruiter.id,
        assignedById: o.manager.id,
      },
    });
    return res.body;
  }

  /** A candidate of the recruiter at Selected on the job. */
  async function selected(o: Awaited<ReturnType<typeof org>>, id: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: o.recruiter.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: id,
        ownerId: o.recruiter.id,
        stage: 'SELECTED',
        stageChanges: {
          create: { toStage: 'SELECTED', changedById: o.manager.id },
        },
      },
      select: { id: true },
    });
    await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: new Date('2031-03-03'),
        createdById: o.manager.id,
      },
    });
    return submission.id;
  }

  const move = async (user: TestUser, submissionId: string, stage: string) =>
    (await send('post', user, `/submissions/${submissionId}/move`, { stage }))
      .status;
  const read = async (user: TestUser, id: string) =>
    (await get(user, `/requirements/${id}`).then((r) => r.body)) as Job;
  const bell = async (user: TestUser) =>
    (await (
      await get(user, '/notifications')
    ).body.items) as {
      kind: string;
      message: string;
    }[];
  const autoNotices = async (user: TestUser) =>
    (await bell(user)).filter((n) => n.kind === 'REQUIREMENT_AUTO_STATUS');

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
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementChange.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirementAssignment.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role },
      });
    }
    await app.close();
  });

  it('a new job leaves the rule off and counts joined candidates', async () => {
    const o = await org();
    const created = await job(o, {});
    expect(created).toMatchObject({
      filledRule: 'OFF',
      autoReopen: true,
      autoStatus: false,
      joinedCount: 0,
    });
    const s = await selected(o, created.id);
    expect(await move(o.manager, s, 'JOINED')).toBe(200);
    expect(await move(o.manager, await selected(o, created.id), 'JOINED')).toBe(
      200,
    );
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'OPEN',
      joinedCount: 2,
    });
  });

  it('closes when the last opening is filled, tells the job people, and reopens when a joined candidate drops', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE' });
    const first = await selected(o, created.id);
    const second = await selected(o, created.id);
    expect(await move(o.manager, first, 'JOINED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'OPEN',
    });
    expect(await move(o.manager, second, 'JOINED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'CLOSED',
      autoStatus: true,
      joinedCount: 2,
    });
    // The Recruiter on the job hears of it; the Manager who made the move does not.
    const [closed, ...rest] = await autoNotices(o.recruiter);
    expect(rest).toHaveLength(0);
    expect(closed?.message).toContain('is now closed');
    expect(await autoNotices(o.manager)).toHaveLength(0);
    const changes = await prisma.requirementChange.findMany({
      where: { requirementId: created.id },
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      fromStatus: 'OPEN',
      toStatus: 'CLOSED',
      changedById: o.manager.id,
    });

    expect(await move(o.manager, second, 'DROPPED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'OPEN',
      autoStatus: false,
      joinedCount: 1,
    });
    const notices = await autoNotices(o.recruiter);
    expect(notices.map((n) => n.message.includes('open again'))).toContain(
      true,
    );
  });

  it('puts the job on hold, and does not reopen when reopening is off', async () => {
    const o = await org();
    const created = await job(o, {
      filledRule: 'HOLD',
      autoReopen: false,
      openings: 1,
    });
    const s = await selected(o, created.id);
    expect(await move(o.manager, s, 'JOINED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'ON_HOLD',
    });
    expect(await move(o.manager, s, 'DROPPED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'ON_HOLD',
    });
  });

  it('never reopens a job a person closed, and a manual reopen is kept', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 1 });
    const s = await selected(o, created.id);
    expect(await move(o.manager, s, 'JOINED')).toBe(200);
    // A person (the Owner, since hold and close need their approval, T-1734) holds it by hand after the rule did:
    // the status is theirs now.
    const closedBy = await send(
      'patch',
      o.boss,
      `/requirements/${created.id}`,
      {
        status: 'ON_HOLD',
      },
    );
    expect(closedBy.body).toMatchObject({
      status: 'ON_HOLD',
      autoStatus: false,
    });
    expect(await move(o.manager, s, 'DROPPED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'ON_HOLD',
    });
    // Reopened by hand while it is not filled: an edit that is not about the rule leaves it.
    const reopened = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        status: 'OPEN',
      },
    );
    expect(reopened.body.status).toBe('OPEN');
  });

  it('raising openings reopens a rule-closed job, and lowering them closes an open one', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 1 });
    const s = await selected(o, created.id);
    expect(await move(o.manager, s, 'JOINED')).toBe(200);
    expect((await read(o.manager, created.id)).status).toBe('CLOSED');
    const raised = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        openings: 3,
      },
    );
    expect(raised.body).toMatchObject({ status: 'OPEN', autoStatus: false });
    const lowered = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        openings: 1,
      },
    );
    expect(lowered.body).toMatchObject({ status: 'CLOSED', autoStatus: true });
  });

  it('turning the rule on for an already filled job closes it', async () => {
    const o = await org();
    const created = await job(o, { openings: 1 });
    expect(await move(o.manager, await selected(o, created.id), 'JOINED')).toBe(
      200,
    );
    expect((await read(o.manager, created.id)).status).toBe('OPEN');
    const on = await send('patch', o.manager, `/requirements/${created.id}`, {
      filledRule: 'CLOSE',
    });
    expect(on.body).toMatchObject({ status: 'CLOSED', autoStatus: true });
  });

  it('refuses a rule that is not one of the three, and a Recruiter cannot set it', async () => {
    const o = await org();
    const created = await job(o, {});
    const bad = await send('patch', o.manager, `/requirements/${created.id}`, {
      filledRule: 'DELETE',
    });
    expect(bad.status).toBe(400);
    const nullRule = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        autoReopen: null,
      },
    );
    expect(nullRule.status).toBe(400);
    const recruiter = await send(
      'patch',
      o.recruiter,
      `/requirements/${created.id}`,
      { filledRule: 'CLOSE' },
    );
    expect(recruiter.status).toBe(403);
  });

  it('counts only live joiners: an archived candidate does not fill an opening', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 2 });
    const first = await selected(o, created.id);
    const second = await selected(o, created.id);
    expect(await move(o.manager, first, 'JOINED')).toBe(200);
    const { candidateId } = await prisma.submission.findUniqueOrThrow({
      where: { id: first },
      select: { candidateId: true },
    });
    // Archiving a candidate does not run the rule (D-162); it only stops counting.
    await prisma.candidate.update({
      where: { id: candidateId },
      data: { archivedAt: new Date() },
    });
    expect(await read(o.manager, created.id)).toMatchObject({
      joinedCount: 0,
    });
    expect(await move(o.manager, second, 'JOINED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'OPEN',
      joinedCount: 1,
    });
  });

  it('a manual reopen of a filled job stays open through later moves and edits', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 1 });
    const first = await selected(o, created.id);
    expect(await move(o.manager, first, 'JOINED')).toBe(200);
    expect((await read(o.manager, created.id)).status).toBe('CLOSED');
    const reopened = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        status: 'OPEN',
      },
    );
    expect(reopened.body.status).toBe('OPEN');
    // A non-rule edit and another candidate joining do not close it again.
    const edited = await send(
      'patch',
      o.manager,
      `/requirements/${created.id}`,
      {
        priority: 'HIGH',
      },
    );
    expect(edited.status).toBe(200);
    const second = await selected(o, created.id);
    expect(await move(o.manager, second, 'JOINED')).toBe(200);
    expect(await move(o.manager, second, 'DROPPED')).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'OPEN',
      joinedCount: 1,
    });
  });

  it('switching the rule off hands the status to people: it no longer reopens', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 1 });
    const s = await selected(o, created.id);
    expect(await move(o.manager, s, 'JOINED')).toBe(200);
    const off = await send('patch', o.manager, `/requirements/${created.id}`, {
      filledRule: 'OFF',
    });
    expect(off.body).toMatchObject({ status: 'CLOSED', autoStatus: false });
    expect(await move(o.manager, s, 'DROPPED')).toBe(200);
    expect((await read(o.manager, created.id)).status).toBe('CLOSED');
  });

  it('two candidates joining at once fill the last two openings: closed once, one notice', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 2 });
    const a = await selected(o, created.id);
    const b = await selected(o, created.id);
    const statuses = await Promise.all([
      move(o.manager, a, 'JOINED'),
      move(o.manager, b, 'JOINED'),
    ]);
    expect(statuses).toEqual([200, 200]);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'CLOSED',
      joinedCount: 2,
    });
    expect(
      await prisma.requirementChange.count({
        where: { requirementId: created.id },
      }),
    ).toBe(1);
    expect(await autoNotices(o.recruiter)).toHaveLength(1);
  });

  it('closes when a Team Lead approves a Recruiter’s request to join', async () => {
    const o = await org();
    const created = await job(o, { filledRule: 'CLOSE', openings: 1 });
    const s = await selected(o, created.id);
    // Approving Joined confirms the joining, so the approving TL owns the client's onboarding (T-2240, D-22240).
    await prisma.client.update({
      where: { id: o.clientId },
      data: { onboardingOwnerId: o.tl.id },
    });
    const asked = await send('post', o.recruiter, '/stage-change-requests', {
      submissionId: s,
      stage: 'JOINED',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const approved = await send(
      'post',
      o.tl,
      `/stage-change-requests/${asked.body.id}/approve`,
    );
    expect(approved.status).toBe(200);
    expect(await read(o.manager, created.id)).toMatchObject({
      status: 'CLOSED',
      autoStatus: true,
    });
    const change = await prisma.requirementChange.findFirstOrThrow({
      where: { requirementId: created.id },
    });
    expect(change.changedById).toBe(o.tl.id);
  });
});
