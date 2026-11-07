import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, STAGES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

type Rule = {
  stage: Stage;
  label: string | null;
  enabled: boolean;
  canSwitchOff: boolean;
  allowedFrom: Stage[];
  requiredChecks: string[];
};

// T-836 (F-103, D-600): agency-defined stage names, allowed transitions and required checks.
// The rules are one agency-wide set shared by every spec file, so this file only ever changes
// INTERVIEW_COMPLETED (no other file moves a candidate there by hand) and removes its row at the end.
const STAGE = 'INTERVIEW_COMPLETED' as const;

describe('Pipeline config (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'put' | 'post',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const rule = (over: Partial<Rule> = {}) => ({
    label: null,
    enabled: true,
    allowedFrom: [] as Stage[],
    requiredChecks: [] as string[],
    ...over,
  });

  async function world() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return { boss, manager, tl, recruiter, accounts, requirement };
  }

  async function submit(
    owner: TestUser,
    requirementId: string,
    withResume = false,
  ) {
    const c = await prisma.candidate.create({
      data: {
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: owner.id,
        ...(withResume
          ? {
              resumeKey: `${randomUUID()}.pdf`,
              resumeFileName: 'resume.pdf',
              resumeMimeType: 'application/pdf',
              resumeSizeBytes: 1000,
              resumeUploadedAt: new Date(),
            }
          : {}),
      },
      select: { id: true },
    });
    const s = await prisma.submission.create({
      data: {
        candidateId: c.id,
        requirementId,
        ownerId: owner.id,
        stage: 'INTERVIEW_SCHEDULED',
        stageChanges: {
          create: { toStage: 'INTERVIEW_SCHEDULED', changedById: owner.id },
        },
      },
      select: { id: true },
    });
    return s.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.pipelineStageRule.deleteMany({ where: { stage: STAGE } });
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine } },
    });
    await prisma.stageChangeRequest.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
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

  it('answers every stage with defaults; Accounts is 403', async () => {
    const { boss, accounts } = await world();
    const res = await get(await sessionFor(boss), '/pipeline-config').expect(
      200,
    );
    expect((res.body.items as Rule[]).map((r) => r.stage)).toEqual([...STAGES]);
    const joined = (res.body.items as Rule[]).find((r) => r.stage === 'JOINED');
    expect(joined?.canSwitchOff).toBe(false);
    await get(await sessionFor(accounts), '/pipeline-config').expect(403);
  });

  it('only the Owner writes (Manager, TL, Recruiter get 403)', async () => {
    const { manager, tl, recruiter } = await world();
    for (const user of [manager, tl, recruiter]) {
      await send(
        'put',
        await sessionFor(user),
        `/pipeline-config/${STAGE}`,
        rule(),
      ).expect(403);
    }
  });

  it('refuses a locked stage switched off, itself as a source, and a duplicate name', async () => {
    const { boss } = await world();
    const cookie = await sessionFor(boss);
    await send(
      'put',
      cookie,
      '/pipeline-config/JOINED',
      rule({ enabled: false }),
    ).expect(422);
    await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      rule({ allowedFrom: [STAGE] }),
    ).expect(422);
    await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      rule({ label: 'screening' }),
    ).expect(409);
    await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      rule({ requiredChecks: ['NOPE'] }),
    ).expect(400);
  });

  it('refuses a rule that strands the stage behind switched-off ones', async () => {
    const { boss } = await world();
    const cookie = await sessionFor(boss);
    await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      rule({ allowedFrom: ['SCREENING'] }),
    ).expect(200);
    // Switching Screening off would leave Interview completed reachable from nothing.
    await send(
      'put',
      cookie,
      '/pipeline-config/SCREENING',
      rule({ enabled: false }),
    ).expect(422);
  });

  it('enforces the transition and the required checks on a move and on a request', async () => {
    const { boss, recruiter, requirement } = await world();
    const bossCookie = await sessionFor(boss);
    await send(
      'put',
      bossCookie,
      `/pipeline-config/${STAGE}`,
      rule({
        label: 'Round done',
        allowedFrom: ['INTERVIEW_SCHEDULED'],
        requiredChecks: ['NOTE', 'RESUME'],
      }),
    ).expect(200);
    const named = await get(bossCookie, '/pipeline-config').expect(200);
    expect(
      (named.body.items as Rule[]).find((r) => r.stage === STAGE)?.label,
    ).toBe('Round done');

    const cookie = await sessionFor(recruiter);
    const bare = await submit(recruiter, requirement.id);
    const move = (id: string, body: object) =>
      send('post', cookie, `/submissions/${id}/move`, {
        stage: STAGE,
        ...body,
      });

    const refused = await move(bare, {}).expect(400);
    expect(refused.body.message).toBe(
      'Before moving to Round done: a note with the move, resume uploaded.',
    );
    await move(bare, { note: 'Went well' }).expect(400);

    const full = await submit(recruiter, requirement.id, true);
    await move(full, {}).expect(400);
    await move(full, { note: 'Went well' }).expect(200);

    // A wrong source stage is refused whatever is filled in.
    const early = await submit(recruiter, requirement.id, true);
    await prisma.submission.update({
      where: { id: early },
      data: { stage: 'INTERESTED' },
    });
    const wrong = await move(early, { note: 'x' }).expect(400);
    expect(wrong.body.message).toMatch(/only from Interview scheduled/);

    await send(
      'put',
      bossCookie,
      `/pipeline-config/${STAGE}`,
      rule({ requiredChecks: ['NOTE'] }),
    ).expect(200);
    await move(early, {}).expect(400);
  });

  it('resetting the rule returns the move to the defaults', async () => {
    const { boss, recruiter, requirement } = await world();
    const cookie = await sessionFor(boss);
    await send('put', cookie, `/pipeline-config/${STAGE}`, rule()).expect(200);
    const id = await submit(recruiter, requirement.id);
    await send('post', await sessionFor(recruiter), `/submissions/${id}/move`, {
      stage: STAGE,
    }).expect(200);
  });
});
