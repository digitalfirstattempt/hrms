import { randomInt, randomUUID } from 'node:crypto';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES, STAGES, type Stage } from '@fa/shared';
import request from 'supertest';
import type { Prisma } from './../src/generated/prisma/client.js';
import { assertMoveAllowed } from './../src/pipeline-config/pipeline-rules.js';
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

// T-836 (F-103, D-662): agency-defined stage names, allowed transitions and required checks.
// The rules are one agency-wide set shared by every spec file, and the files run in parallel, so a rule that is
// saved here must not stop another file's moves. Every saved rule keeps all sources but INTERVIEW_COMPLETED (no
// other file moves a candidate out of it by hand) and is removed at the end. Required checks bite on every move,
// so they are tried inside a rolled-back transaction, where no other file sees them.
const STAGE = 'CV_SUBMITTED' as const;
const DROP = 'DROPPED' as const;
const NOT_FROM = 'INTERVIEW_COMPLETED' as const;
const except = (stage: Stage) =>
  STAGES.filter((s) => s !== stage && s !== NOT_FROM);

class Rollback extends Error {}

const mine = () => ({ candidate: { ownerId: { in: userIds } } });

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
        agencyId: BOOTSTRAP_AGENCY_ID,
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
    stage: Stage = 'INTERESTED',
  ) {
    const c = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: owner.id,
      },
      select: { id: true },
    });
    const s = await prisma.submission.create({
      data: {
        candidateId: c.id,
        requirementId,
        ownerId: owner.id,
        stage,
        stageChanges: {
          create: { toStage: stage, changedById: owner.id },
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
    await prisma.pipelineStageRule.deleteMany({
      where: { stage: { in: [STAGE, DROP, 'SCREENING'] } },
    });
    await prisma.interviewChange.deleteMany({
      where: { interview: { submission: mine() } },
    });
    await prisma.interview.deleteMany({ where: { submission: mine() } });
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine() } },
    });
    await prisma.stageChangeRequest.deleteMany({
      where: { submission: mine() },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine() },
    });
    await prisma.submission.deleteMany({ where: mine() });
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

  it('answers every stage with defaults; Accounts reads it too', async () => {
    const { boss, accounts } = await world();
    const res = await get(await sessionFor(boss), '/pipeline-config').expect(
      200,
    );
    expect((res.body.items as Rule[]).map((r) => r.stage)).toEqual([...STAGES]);
    const joined = (res.body.items as Rule[]).find((r) => r.stage === 'JOINED');
    expect(joined?.canSwitchOff).toBe(false);
    // Accounts only reads the names (T-836a); the write stays with the Owner.
    await get(await sessionFor(accounts), '/pipeline-config').expect(200);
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

  it('refuses a locked stage switched off, itself as a source, rules on system stages and a duplicate name', async () => {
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
    // The system moves candidates into these, so sources and checks could never apply.
    for (const system of [
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'JOINED',
    ] as const) {
      await send(
        'put',
        cookie,
        `/pipeline-config/${system}`,
        rule({ allowedFrom: ['INTERESTED'] }),
      ).expect(422);
      await send(
        'put',
        cookie,
        `/pipeline-config/${system}`,
        rule({ requiredChecks: ['NOTE'] }),
      ).expect(422);
    }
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

  it('checks the name when the label is left out, and clears a stale one', async () => {
    const { boss } = await world();
    const cookie = await sessionFor(boss);
    const noLabel = {
      enabled: true,
      allowedFrom: except(STAGE),
      requiredChecks: [] as string[],
    };
    await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      rule({ label: 'Round done', allowedFrom: except(STAGE) }),
    ).expect(200);
    // Screening takes the default name of CV submitted while that stage is renamed: allowed.
    await send(
      'put',
      cookie,
      '/pipeline-config/SCREENING',
      rule({ label: 'CV submitted' }),
    ).expect(200);
    // Leaving the label out means "default name", which Screening now has: clash, nothing saved.
    await send('put', cookie, `/pipeline-config/${STAGE}`, noLabel).expect(409);
    await send('put', cookie, '/pipeline-config/SCREENING', rule()).expect(200);
    const saved = await send(
      'put',
      cookie,
      `/pipeline-config/${STAGE}`,
      noLabel,
    ).expect(200);
    expect(
      (saved.body.items as Rule[]).find((r) => r.stage === STAGE)?.label,
    ).toBeNull();
    await send('put', cookie, `/pipeline-config/${STAGE}`, rule()).expect(200);
  });

  it('serialises concurrent saves', async () => {
    const { boss } = await world();
    const cookie = await sessionFor(boss);
    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        send(
          'put',
          cookie,
          `/pipeline-config/${STAGE}`,
          rule({ allowedFrom: except(STAGE) }),
        ),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    await send('put', cookie, `/pipeline-config/${STAGE}`, rule()).expect(200);
  });

  it('enforces the allowed sources on a move', async () => {
    const { boss, recruiter, requirement } = await world();
    const bossCookie = await sessionFor(boss);
    await send(
      'put',
      bossCookie,
      `/pipeline-config/${STAGE}`,
      rule({ label: 'Round done', allowedFrom: except(STAGE) }),
    ).expect(200);
    const named = await get(bossCookie, '/pipeline-config').expect(200);
    expect(
      (named.body.items as Rule[]).find((r) => r.stage === STAGE)?.label,
    ).toBe('Round done');

    const cookie = await sessionFor(recruiter);
    const move = (id: string) =>
      send('post', cookie, `/submissions/${id}/move`, { stage: STAGE });
    const blocked = await submit(recruiter, requirement.id, NOT_FROM);
    const wrong = await move(blocked).expect(400);
    expect(wrong.body.message).toMatch(
      /^A candidate can move to Round done only from /,
    );
    const open = await submit(recruiter, requirement.id);
    await move(open).expect(200);
    await send('put', bossCookie, `/pipeline-config/${STAGE}`, rule()).expect(
      200,
    );
  });

  it('counts only scheduled and completed interviews (real database, rolled back)', async () => {
    const { recruiter, requirement } = await world();
    const id = await submit(recruiter, requirement.id);
    const interview = (status: 'CANCELLED' | 'NO_SHOW' | 'SCHEDULED') =>
      prisma.interview.create({
        data: {
          submissionId: id,
          scheduledAt: new Date(),
          status,
          createdById: recruiter.id,
        },
      });
    await interview('CANCELLED');
    await interview('NO_SHOW');
    const attempt = async (
      assert: (tx: Prisma.TransactionClient) => Promise<void>,
    ) => {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.pipelineStageRule.upsert({
            where: {
              agencyId_stage: { agencyId: BOOTSTRAP_AGENCY_ID, stage: STAGE },
            },
            create: {
              agencyId: BOOTSTRAP_AGENCY_ID,
              stage: STAGE,
              enabled: true,
              allowedFrom: [],
              requiredChecks: ['INTERVIEW', 'RESUME'],
            },
            update: { requiredChecks: ['INTERVIEW', 'RESUME'] },
          });
          await assert(tx);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
    };
    const move = {
      submissionId: id,
      from: 'INTERESTED' as Stage,
      to: STAGE,
      note: null,
    };
    await attempt(async (tx) => {
      await expect(assertMoveAllowed(tx, move)).rejects.toThrow(
        'Before moving to CV submitted: at least one scheduled or completed interview, resume uploaded.',
      );
    });
    await interview('SCHEDULED');
    await attempt(async (tx) => {
      await expect(assertMoveAllowed(tx, move)).rejects.toThrow(
        'Before moving to CV submitted: resume uploaded.',
      );
    });
  });

  it('checks the rules again when a request is approved', async () => {
    const { boss, tl, recruiter, requirement } = await world();
    const bossCookie = await sessionFor(boss);
    const id = await submit(recruiter, requirement.id, NOT_FROM);
    const asked = await send(
      'post',
      await sessionFor(recruiter),
      '/stage-change-requests',
      { submissionId: id, stage: DROP, note: 'Not interested.' },
    );
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    // The Owner tightens Dropped after the request was made: nobody may drop from Interview completed.
    await send(
      'put',
      bossCookie,
      `/pipeline-config/${DROP}`,
      rule({ allowedFrom: except(DROP) }),
    ).expect(200);
    const refused = await send(
      'post',
      await sessionFor(tl),
      `/stage-change-requests/${asked.body.id}/approve`,
    ).expect(400);
    expect(refused.body.message).toMatch(/only from /);
    const after = await prisma.submission.findUniqueOrThrow({
      where: { id },
      select: { stage: true },
    });
    expect(after.stage).toBe(NOT_FROM);
    const pending = await prisma.stageChangeRequest.findUniqueOrThrow({
      where: { id: asked.body.id },
      select: { status: true },
    });
    expect(pending.status).toBe('PENDING');
    // Loosened again, the same request goes through.
    await send('put', bossCookie, `/pipeline-config/${DROP}`, rule()).expect(
      200,
    );
    await send(
      'post',
      await sessionFor(tl),
      `/stage-change-requests/${asked.body.id}/approve`,
    ).expect(200);
  });

  it('resetting the rule returns the move to the defaults', async () => {
    const { boss, recruiter, requirement } = await world();
    const cookie = await sessionFor(boss);
    await send('put', cookie, `/pipeline-config/${STAGE}`, rule()).expect(200);
    const id = await submit(recruiter, requirement.id, NOT_FROM);
    await send('post', await sessionFor(recruiter), `/submissions/${id}/move`, {
      stage: STAGE,
    }).expect(200);
  });
});
