import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage, type StageRequestStatus } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

type StageRequest = {
  id: string;
  fromStage: Stage;
  toStage: Stage;
  status: StageRequestStatus;
  requestedBy: { id: string };
  note: string | null;
  decidedBy: { id: string } | null;
  decisionNote: string | null;
  canDecide: boolean;
  canCancel: boolean;
  submission: { id: string; stage: Stage; candidate: { name: string } };
};

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-800 (D-133): a Recruiter asks for a move to Selected, Joined or Dropped; their direct line approves.
describe('Stage-change requests (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** Owner, Manager (owns the client), TL, the TL's recruiter, a recruiter reporting straight to the Manager, an outsider TL, Accounts. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const directRecruiter = await createDeepa('RECRUITER', manager.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    const otherRecruiter = await createDeepa('RECRUITER', otherTl.id);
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
    return {
      boss,
      manager,
      tl,
      recruiter,
      directRecruiter,
      otherManager,
      otherTl,
      otherRecruiter,
      accounts,
      requirement,
    };
  }

  /** The candidate of `owner`, put forward for the requirement, at Interested. */
  async function submit(owner: TestUser, requirementId: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: owner.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stageChanges: {
          create: { toStage: 'INTERESTED', changedById: owner.id },
        },
      },
      select: { id: true },
    });
    return submission.id;
  }

  const ask = async (
    user: TestUser,
    submissionId: string,
    stage: Stage,
    note?: string,
  ) =>
    post(await sessionFor(user), '/stage-change-requests', {
      submissionId,
      stage,
      note,
    });

  const stageOf = async (submissionId: string) =>
    (await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } }))
      .stage;

  const bell = async (user: TestUser) =>
    (await get(await sessionFor(user), '/notifications').expect(200)).body
      .items as { kind: string; message: string }[];

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    // The integration is in the shared agency, so other files' stage moves emit to it while this runs;
    // switch it off first so no new delivery lands between the two deletes.
    await prisma.integration.updateMany({
      where: { createdById: { in: userIds } },
      data: { active: false },
    });
    await prisma.webhookDelivery.deleteMany({
      where: { integration: { createdById: { in: userIds } } },
    });
    await prisma.integration.deleteMany({
      where: { createdById: { in: userIds } },
    });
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
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('a Recruiter’s direct move', () => {
    it('is refused for Selected, Joined and Dropped (403) and allowed for the other stages', async () => {
      const { recruiter, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const cookie = await sessionFor(recruiter);
      for (const stage of ['SELECTED', 'JOINED', 'DROPPED']) {
        const res = await post(cookie, `/submissions/${id}/move`, { stage });
        expect(res.status).toBe(403);
        // Joined goes to the onboarding owner (T-2363, D-22363), the others to the Recruiter's line.
        expect(res.body.message).toMatch(
          stage === 'JOINED' ? /onboarding owner/ : /needs approval/,
        );
      }
      expect(await stageOf(id)).toBe('INTERESTED');
      await post(cookie, `/submissions/${id}/move`, {
        stage: 'SCREENING',
      }).expect(200);
    });

    it('is not limited for a Team Lead, a Manager or the Owner', async () => {
      const { tl, manager, boss, recruiter, requirement } = await org();
      for (const [user, stage] of [
        [tl, 'SELECTED'],
        [manager, 'DROPPED'],
        [boss, 'SELECTED'],
      ] as const) {
        const id = await submit(recruiter, requirement.id);
        await post(await sessionFor(user), `/submissions/${id}/move`, {
          stage,
        }).expect(200);
        expect(await stageOf(id)).toBe(stage);
      }
    });
  });

  describe('POST /stage-change-requests', () => {
    it('asks without moving: pending on the candidate, the TL is told, a second request is 409 (acceptance)', async () => {
      const { recruiter, tl, manager, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const res = await ask(recruiter, id, 'SELECTED', 'Client said yes.');
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        fromStage: 'INTERESTED',
        toStage: 'SELECTED',
        status: 'PENDING',
        note: 'Client said yes.',
        requestedBy: { id: recruiter.id },
        decidedBy: null,
        canDecide: false,
        canCancel: true,
      });
      expect(await stageOf(id)).toBe('INTERESTED');

      const board = await get(
        await sessionFor(recruiter),
        `/submissions/${id}`,
      );
      expect(board.body.pendingRequest).toMatchObject({
        id: res.body.id,
        toStage: 'SELECTED',
        requestedBy: { id: recruiter.id },
      });

      expect(await bell(tl)).toEqual([
        expect.objectContaining({
          kind: 'STAGE_CHANGE_ASKED',
          message: expect.stringContaining('to Selected'),
        }),
      ]);
      // Only the approver is told.
      expect(await bell(manager)).toEqual([]);

      const again = await ask(recruiter, id, 'DROPPED');
      expect(again.status).toBe(409);
      expect(again.body.message).toMatch(/already waiting/);
    });

    it('two requests at once leave exactly one pending', async () => {
      const { recruiter, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const results = await Promise.all([
        ask(recruiter, id, 'SELECTED'),
        ask(recruiter, id, 'DROPPED'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(
        await prisma.stageChangeRequest.count({
          where: { submissionId: id, status: 'PENDING' },
        }),
      ).toBe(1);
    });

    it('is refused for a stage that needs no approval, the current stage and Joined without a joining date (400)', async () => {
      const { recruiter, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      expect((await ask(recruiter, id, 'SCREENING')).status).toBe(400);
      expect((await ask(recruiter, id, 'INTERESTED')).status).toBe(400);
      const joined = await ask(recruiter, id, 'JOINED');
      expect(joined.status).toBe(400);
      expect(joined.body.message).toBe('Set the joining date first.');
      expect(
        await prisma.stageChangeRequest.count({ where: { submissionId: id } }),
      ).toBe(0);
    });

    it('is 404 for a candidate that is not the caller’s, 400 for a TL or Manager asking for anything but Joined, 403 for the Owner and Accounts', async () => {
      const {
        recruiter,
        otherRecruiter,
        tl,
        manager,
        boss,
        accounts,
        requirement,
      } = await org();
      const id = await submit(recruiter, requirement.id);
      expect((await ask(otherRecruiter, id, 'SELECTED')).status).toBe(404);
      for (const user of [tl, manager]) {
        expect((await ask(user, id, 'SELECTED')).status).toBe(400);
      }
      for (const user of [boss, accounts]) {
        expect((await ask(user, id, 'SELECTED')).status).toBe(403);
      }
    });
  });

  describe('approve', () => {
    it('queues a submission.stage_changed webhook for the approved move (T-872)', async () => {
      const { boss, recruiter, tl, requirement } = await org();
      const integration = await prisma.integration.create({
        data: {
          name: 'Deepa CRM',
          targetUrl: 'https://hooks.example.com/fa',
          events: ['submission.stage_changed'],
          secretCipher: 'unused',
          secretHint: 'test',
          createdById: boss.id,
        },
      });
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED', 'Offer accepted.');
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(200);
      const rows = await prisma.webhookDelivery.findMany({
        where: { integrationId: integration.id },
      });
      const mine = rows.filter(
        (d) => (d.payload as { submissionId?: string }).submissionId === id,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        event: 'submission.stage_changed',
        status: 'PENDING',
        payload: { submissionId: id, stage: 'SELECTED' },
      });
    });

    it('moves the stage with the normal log row, tells the Recruiter and clears the pending state (acceptance)', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED', 'Offer accepted.');
      const res = await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
        { note: 'Well done.' },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'APPROVED',
        decidedBy: { id: tl.id },
        decisionNote: 'Well done.',
        canDecide: false,
        submission: { stage: 'SELECTED' },
      });
      expect(await stageOf(id)).toBe('SELECTED');

      const log = await prisma.submissionStageChange.findMany({
        where: { submissionId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.at(-1)).toMatchObject({
        fromStage: 'INTERESTED',
        toStage: 'SELECTED',
        changedById: tl.id,
        note: 'Approved request from Deepa: Offer accepted.',
      });
      expect(log).toHaveLength(2);

      // The decision, and the Selected notice the move sends to the owner's line (T-1649).
      expect(await bell(recruiter)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'STAGE_CHANGE_DECIDED',
            message: expect.stringContaining('approved moving'),
          }),
          expect.objectContaining({ kind: 'CANDIDATE_SELECTED' }),
        ]),
      );
      const board = await get(
        await sessionFor(recruiter),
        `/submissions/${id}`,
      );
      expect(board.body.pendingRequest).toBeNull();
      // A new request is allowed once the first is decided.
      expect((await ask(recruiter, id, 'DROPPED')).status).toBe(201);
    });

    it('an approved Dropped request drops the candidate', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'DROPPED');
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(200);
      expect(await stageOf(id)).toBe('DROPPED');
    });

    it('an approved Joined request needs the joining row, then moves to Joined', async () => {
      const {
        recruiter,
        tl,
        requirement,
        boss,
        manager,
        accounts,
        otherManager,
        otherRecruiter,
      } = await org();
      const id = await submit(recruiter, requirement.id);
      // Approving Joined from Pending confirms the joining, so the approving TL owns the client's onboarding (T-2240).
      await prisma.client.updateMany({
        where: { requirements: { some: { id: requirement.id } } },
        data: { onboardingOwnerId: tl.id },
      });
      const joiningDate = new Date('2030-01-15');
      await prisma.joining.create({
        data: { submissionId: id, joiningDate, createdById: tl.id },
      });
      const asked = await ask(recruiter, id, 'JOINED');
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      await prisma.joining.delete({ where: { submissionId: id } });
      const refused = await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      );
      expect(refused.status).toBe(400);
      expect(await stageOf(id)).toBe('INTERESTED');
      await prisma.joining.create({
        data: { submissionId: id, joiningDate, createdById: tl.id },
      });
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(200);
      expect(await stageOf(id)).toBe('JOINED');
      const named = await prisma.submission.findUniqueOrThrow({
        where: { id },
        select: {
          candidate: { select: { name: true } },
          requirement: { select: { client: { select: { name: true } } } },
        },
      });
      const candidateName = named.candidate.name;
      const clientName = named.requirement.client.name;
      // T-911: the Owner, the client's Manager and the Recruiter hear of it; the approver and anyone outside the scope do not.
      const joinedNotices = async (user: TestUser) =>
        (await bell(user)).filter(
          (n) =>
            n.kind === 'CANDIDATE_JOINED' && n.message.includes(candidateName),
        );
      for (const user of [boss, manager, recruiter]) {
        const [notice, ...rest] = await joinedNotices(user);
        expect(rest).toHaveLength(0);
        expect(notice?.message).toBe(
          `${tl.name} marked ${candidateName} as joined at ${clientName}.`,
        );
      }
      for (const user of [tl, accounts, otherManager, otherRecruiter]) {
        expect(await joinedNotices(user)).toHaveLength(0);
      }
    });

    it('the direct Manager approves for a Recruiter with no Team Lead, and the Owner approves for anyone', async () => {
      const { directRecruiter, recruiter, manager, boss, requirement } =
        await org();
      const first = await submit(directRecruiter, requirement.id);
      const askedFirst = await ask(directRecruiter, first, 'SELECTED');
      await post(
        await sessionFor(manager),
        `/stage-change-requests/${askedFirst.body.id}/approve`,
      ).expect(200);
      const second = await submit(recruiter, requirement.id);
      const askedSecond = await ask(recruiter, second, 'SELECTED');
      await post(
        await sessionFor(boss),
        `/stage-change-requests/${askedSecond.body.id}/approve`,
      ).expect(200);
      expect(await stageOf(first)).toBe('SELECTED');
      expect(await stageOf(second)).toBe('SELECTED');
    });

    it('is 403 for a Manager above the Team Lead and for a Recruiter, 404 outside the scope (approver outside the chain)', async () => {
      const {
        recruiter,
        manager,
        otherManager,
        otherTl,
        otherRecruiter,
        requirement,
      } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      const path = `/stage-change-requests/${asked.body.id}/approve`;
      // Sees it (their client) but is not the direct line.
      expect((await post(await sessionFor(manager), path)).status).toBe(403);
      expect((await post(await sessionFor(recruiter), path)).status).toBe(403);
      expect((await post(await sessionFor(otherRecruiter), path)).status).toBe(
        403,
      );
      // Outside the team and the client.
      expect((await post(await sessionFor(otherTl), path)).status).toBe(404);
      expect((await post(await sessionFor(otherManager), path)).status).toBe(
        404,
      );
      expect(await stageOf(id)).toBe('INTERESTED');
    });

    it('two approvals at once move the stage once', async () => {
      const { recruiter, tl, boss, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      const path = `/stage-change-requests/${asked.body.id}/approve`;
      const results = await Promise.all([
        post(await sessionFor(tl), path),
        post(await sessionFor(boss), path),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.submissionStageChange.count({
          where: { submissionId: id, toStage: 'SELECTED' },
        }),
      ).toBe(1);
    });

    it('is 409 and moves nothing when the request is out of date (T-816, D-154)', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      await post(await sessionFor(tl), `/submissions/${id}/move`, {
        stage: 'SCREENING',
      }).expect(200);
      const res = await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      );
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/out of date/);
      expect(await stageOf(id)).toBe('SCREENING');
      const [row] = await prisma.stageChangeRequest.findMany({
        where: { id: asked.body.id },
      });
      expect(row.status).toBe('OUT_OF_DATE');
    });
  });

  // T-816 (D-154): any stage change closes the pending request whose fromStage the submission has left.
  describe('a move while a request is pending', () => {
    const read = async (user: TestUser, id: string) =>
      (
        await get(
          await sessionFor(user),
          '/stage-change-requests?pageSize=100',
        ).expect(200)
      ).body.items.find((r: StageRequest) => r.id === id) as StageRequest;

    it('a lead’s direct move closes it as Out of date, logs who moved, and the list shows no live buttons (acceptance)', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED', 'Offer accepted');
      await post(await sessionFor(tl), `/submissions/${id}/move`, {
        stage: 'SCREENING',
      }).expect(200);
      const seen = await read(tl, asked.body.id);
      expect(seen.status).toBe('OUT_OF_DATE');
      expect(seen.canDecide).toBe(false);
      expect(seen.canCancel).toBe(false);
      expect(seen.decidedBy?.id).toBe(tl.id);
      expect(seen.decisionNote).toMatch(/moved from Interested to Screening/);
      const own = await read(recruiter, asked.body.id);
      expect(own.canCancel).toBe(false);
      const log = await prisma.stageRequestStatusChange.findMany({
        where: { requestId: asked.body.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => [l.fromStatus, l.toStatus])).toEqual([
        [null, 'PENDING'],
        ['PENDING', 'OUT_OF_DATE'],
      ]);
      expect(log[1].changedById).toBe(tl.id);
      // The pending marker on the submission is gone, and the candidate can be asked for again.
      await ask(recruiter, id, 'SELECTED').then((r) =>
        expect(r.status).toBe(201),
      );
      for (const action of ['approve', 'reject', 'cancel']) {
        const who = action === 'cancel' ? recruiter : tl;
        const res = await post(
          await sessionFor(who),
          `/stage-change-requests/${asked.body.id}/${action}`,
          { note: 'x' },
        );
        expect(res.status).toBe(409);
      }
    });

    it('the Recruiter’s own non-approval move is allowed and also closes it', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'DROPPED');
      await post(await sessionFor(recruiter), `/submissions/${id}/move`, {
        stage: 'SCREENING',
      }).expect(200);
      expect((await read(tl, asked.body.id)).status).toBe('OUT_OF_DATE');
      expect(await stageOf(id)).toBe('SCREENING');
    });

    it('an interview scheduled meanwhile closes it too (every stage path)', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      await post(await sessionFor(recruiter), '/interviews', {
        submissionId: id,
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      }).expect(201);
      expect(await stageOf(id)).toBe('INTERVIEW_SCHEDULED');
      expect((await read(tl, asked.body.id)).status).toBe('OUT_OF_DATE');
    });

    it('approving a request does not mark itself out of date', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(200);
      expect((await read(tl, asked.body.id)).status).toBe('APPROVED');
    });
  });

  describe('reject and cancel', () => {
    it('reject needs a reason (400), leaves the stage and tells the Recruiter the reason (acceptance)', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'SELECTED');
      const path = `/stage-change-requests/${asked.body.id}/reject`;
      const cookie = await sessionFor(tl);
      expect((await post(cookie, path, {})).status).toBe(400);
      expect((await post(cookie, path, { note: '   ' })).status).toBe(400);
      const res = await post(cookie, path, {
        note: 'Client has not confirmed.',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Client has not confirmed.',
        decidedBy: { id: tl.id },
      });
      expect(await stageOf(id)).toBe('INTERESTED');
      expect(
        await prisma.submissionStageChange.count({
          where: { submissionId: id },
        }),
      ).toBe(1);
      expect(await bell(recruiter)).toEqual([
        expect.objectContaining({
          kind: 'STAGE_CHANGE_DECIDED',
          message: expect.stringContaining('Client has not confirmed.'),
        }),
      ]);
      // Already decided: a second decision is 409.
      expect((await post(cookie, path, { note: 'Again.' })).status).toBe(409);
    });

    it('the Recruiter cancels their own pending request; nobody else can, and a cancelled one cannot be approved', async () => {
      const { recruiter, tl, requirement } = await org();
      const id = await submit(recruiter, requirement.id);
      const asked = await ask(recruiter, id, 'DROPPED');
      const base = `/stage-change-requests/${asked.body.id}`;
      expect((await post(await sessionFor(tl), `${base}/cancel`)).status).toBe(
        403,
      );
      const res = await post(await sessionFor(recruiter), `${base}/cancel`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', canCancel: false });
      expect((await post(await sessionFor(tl), `${base}/approve`)).status).toBe(
        409,
      );
      expect(await stageOf(id)).toBe('INTERESTED');
      expect((await ask(recruiter, id, 'DROPPED')).status).toBe(201);
    });
  });

  describe('GET /stage-change-requests', () => {
    it('lists by scope with status, who and when; toDecide is the caller’s own approvals', async () => {
      const {
        recruiter,
        directRecruiter,
        otherRecruiter,
        tl,
        manager,
        otherTl,
        accounts,
        boss,
        requirement,
      } = await org();
      const a = await submit(recruiter, requirement.id);
      const b = await submit(directRecruiter, requirement.id);
      const askedA = await ask(recruiter, a, 'SELECTED');
      await ask(directRecruiter, b, 'DROPPED');
      await post(
        await sessionFor(tl),
        `/stage-change-requests/${askedA.body.id}/reject`,
        { note: 'Not yet.' },
      ).expect(200);

      const list = async (user: TestUser, query = '') =>
        (
          await get(
            await sessionFor(user),
            `/stage-change-requests${query}`,
          ).expect(200)
        ).body as { items: StageRequest[]; total: number };

      const mine = await list(recruiter);
      expect(mine.items.map((r) => r.id)).toEqual([askedA.body.id]);
      expect(mine.items[0]).toMatchObject({
        status: 'REJECTED',
        requestedBy: { id: recruiter.id },
        decidedBy: { id: tl.id },
        decisionNote: 'Not yet.',
      });
      expect((await list(otherRecruiter)).total).toBe(0);
      expect((await list(otherTl)).total).toBe(0);
      // The TL's team: the one request; their own approvals: none left pending.
      expect((await list(tl)).total).toBe(1);
      expect((await list(tl, '?toDecide=true')).total).toBe(0);
      // The Manager sees both (their client) but decides only the direct Recruiter's.
      expect((await list(manager)).total).toBe(2);
      const toDecide = await list(manager, '?toDecide=true');
      expect(toDecide.items).toHaveLength(1);
      expect(toDecide.items[0]).toMatchObject({
        status: 'PENDING',
        canDecide: true,
      });
      expect((await list(manager, '?status=REJECTED')).total).toBe(1);
      // The Owner sees every request, so at least these two, and decides all pending ones.
      expect((await list(boss, '?toDecide=true')).total).toBeGreaterThanOrEqual(
        1,
      );
      expect(
        (await get(await sessionFor(accounts), '/stage-change-requests'))
          .status,
      ).toBe(403);
      expect(
        (
          await get(
            await sessionFor(boss),
            '/stage-change-requests?status=NOPE',
          )
        ).status,
      ).toBe(400);
    });
  });
});
