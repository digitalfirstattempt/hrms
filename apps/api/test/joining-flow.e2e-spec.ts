import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-2157 (Excel FLOW-031, FLOW-036, FLOW-037; D-22157 to D-22157c): interview date without a time and its mode, the
// Selected handoff to the onboarding person, preliminary and final remarks, and the Pending / Joined confirmed / Not
// joined follow-up states of a joining.
describe('Joining flow (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body?: object) =>
    send('post', cookie, path, body);
  const patch = (cookie: string, path: string, body?: object) =>
    send('patch', cookie, path, body);

  /** Owner, Manager, the Manager's TL (the client's onboarding person) and the TL's Recruiter, with a candidate put forward. */
  async function pipeline() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        onboardingOwnerId: tl.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
      select: { id: true },
    });
    const recCookie = await sessionFor(rec);
    const name = uniqueName();
    const candidate = await post(recCookie, '/candidates', {
      name,
      phone: randomPhone(),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const submission = await post(recCookie, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: requirement.id,
    });
    expect(submission.status, JSON.stringify(submission.body)).toBe(201);
    return {
      boss,
      manager,
      tl,
      rec,
      client,
      candidateName: name,
      submissionId: submission.body.id as string,
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie,
    };
  }

  const move = (
    cookie: string,
    submissionId: string,
    stage: Stage,
    body: object = {},
  ) => post(cookie, `/submissions/${submissionId}/move`, { stage, ...body });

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
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joiningDropChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submission: mine } },
    });
    await prisma.stageChangeRequest.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChangeNoteEdit.deleteMany({
      where: { stageChange: { submission: mine } },
    });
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

  describe('interview date without a time, and the mode (FLOW-031)', () => {
    it('books a round on a day alone, adds the time later without a reschedule, and keeps the mode', async () => {
      const { tlCookie, submissionId } = await pipeline();
      const created = await post(tlCookie, '/interviews', {
        submissionId,
        scheduledAt: '2026-12-03',
        mode: 'VIDEO',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({
        // The start of 3 Dec in India.
        scheduledAt: '2026-12-02T18:30:00.000Z',
        timeSet: false,
        originalTimeSet: false,
        mode: 'VIDEO',
        location: null,
        rescheduleCount: 0,
      });
      const id = created.body.id as string;

      // The time on the same day is not a move: no reason or side, no count, but the log keeps it.
      const timed = await patch(tlCookie, `/interviews/${id}`, {
        scheduledAt: '2026-12-03T15:00:00+05:30',
      });
      expect(timed.status, JSON.stringify(timed.body)).toBe(200);
      expect(timed.body).toMatchObject({
        scheduledAt: '2026-12-03T09:30:00.000Z',
        timeSet: true,
        rescheduleCount: 0,
        originalScheduledAt: '2026-12-02T18:30:00.000Z',
        // The time added later does not change how the round was first booked (T-2241b).
        originalTimeSet: false,
      });
      const log = await get(tlCookie, `/interviews/${id}/changes`).expect(200);
      expect(log.body.items[0]).toMatchObject({
        fromScheduledAt: '2026-12-02T18:30:00.000Z',
        fromTimeSet: false,
        toScheduledAt: '2026-12-03T09:30:00.000Z',
        toTimeSet: true,
        rescheduleSide: null,
      });
      // The first row says the round was booked with no time (T-2241), so the log prints no midnight.
      expect(log.body.items[1]).toMatchObject({
        fromScheduledAt: null,
        toScheduledAt: '2026-12-02T18:30:00.000Z',
        toTimeSet: false,
      });

      // Another day is a reschedule again: reason and side are needed.
      await patch(tlCookie, `/interviews/${id}`, {
        scheduledAt: '2026-12-04',
      }).expect(400);

      // The mode is a tracked detail: a change needs the reason and logs before and after.
      await patch(tlCookie, `/interviews/${id}`, { mode: 'PHONE' }).expect(400);
      await patch(tlCookie, `/interviews/${id}`, {
        mode: 'BY_POST',
        note: 'x',
      }).expect(400);
      const phone = await patch(tlCookie, `/interviews/${id}`, {
        mode: 'PHONE',
        note: 'Client switched to a call',
      }).expect(200);
      expect(phone.body.mode).toBe('PHONE');
      const after = await get(tlCookie, `/interviews/${id}/changes`).expect(
        200,
      );
      expect(after.body.items[0]).toMatchObject({
        changedDetails: ['MODE'],
        fromMode: 'VIDEO',
        toMode: 'PHONE',
      });
    });

    it('a moved round says whether its first booking had a time (T-2241b)', async () => {
      const { tlCookie, submissionId } = await pipeline();
      const dayOnly = await post(tlCookie, '/interviews', {
        submissionId,
        scheduledAt: '2026-12-07',
      }).expect(201);
      const moved = await patch(tlCookie, `/interviews/${dayOnly.body.id}`, {
        scheduledAt: '2026-12-09T11:00:00+05:30',
        note: 'Candidate travelling',
        rescheduleSide: 'CANDIDATE',
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body).toMatchObject({
        rescheduleCount: 1,
        timeSet: true,
        originalScheduledAt: '2026-12-06T18:30:00.000Z',
        originalTimeSet: false,
      });
      const listed = await get(
        tlCookie,
        `/interviews?candidateId=${dayOnly.body.submission.candidate.id}`,
      ).expect(200);
      expect(
        listed.body.items.find((i: { id: string }) => i.id === dayOnly.body.id),
      ).toMatchObject({ originalTimeSet: false, timeSet: true });

      const timed = await post(tlCookie, '/interviews', {
        submissionId,
        scheduledAt: '2026-12-08T10:00:00+05:30',
      }).expect(201);
      const movedDay = await patch(tlCookie, `/interviews/${timed.body.id}`, {
        scheduledAt: '2026-12-10',
        note: 'Client asked for another day',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      expect(movedDay.body).toMatchObject({
        timeSet: false,
        originalScheduledAt: '2026-12-08T04:30:00.000Z',
        originalTimeSet: true,
      });
    });

    it('refuses a time with no offset or a day in another form', async () => {
      const { tlCookie, submissionId } = await pipeline();
      for (const scheduledAt of ['2026-12-03T15:00:00', '03-12-2026', '']) {
        await post(tlCookie, '/interviews', {
          submissionId,
          scheduledAt,
        }).expect(400);
      }
    });

    it('Proceed for interview books a round with a date only and a mode', async () => {
      const { tlCookie, submissionId } = await pipeline();
      const moved = await move(tlCookie, submissionId, 'INTERVIEW_SCHEDULED', {
        status: 'PROCEED_FOR_INTERVIEW',
        interviewAt: '2026-12-05',
        interviewMode: 'IN_PERSON',
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      const list = await get(
        tlCookie,
        `/interviews?submissionId=${submissionId}`,
      ).expect(200);
      expect(list.body.items).toEqual([
        expect.objectContaining({
          scheduledAt: '2026-12-04T18:30:00.000Z',
          timeSet: false,
          mode: 'IN_PERSON',
        }),
      ]);
      // The mode goes only with the move that books the round.
      await move(tlCookie, submissionId, 'SCREENING', {
        interviewMode: 'PHONE',
      }).expect(400);
    });
  });

  describe('Selected handoff and joining outcome (FLOW-036, FLOW-037)', () => {
    it('hands the candidate to the onboarding person, keeps both remarks and reads Pending, Joined confirmed and Not joined', async () => {
      const {
        manager,
        tl,
        rec,
        client,
        candidateName,
        submissionId,
        managerCookie,
        tlCookie,
        recCookie,
      } = await pipeline();
      await move(managerCookie, submissionId, 'SELECTED', {
        note: 'Offer accepted, joins Monday',
      }).expect(200);

      // The onboarding person gets the handoff popup notice; the recruiter the plain one; the mover nothing.
      const notices = await prisma.notification.findMany({
        where: { userId: { in: [manager.id, tl.id, rec.id] } },
        select: { userId: true, kind: true, message: true },
      });
      expect(notices).toEqual(
        expect.arrayContaining([
          {
            userId: tl.id,
            kind: 'JOINING_HANDOFF',
            message: expect.stringContaining(
              `selected ${candidateName} at ${client.name}. You are the onboarding person`,
            ),
          },
          expect.objectContaining({
            userId: rec.id,
            kind: 'CANDIDATE_SELECTED',
          }),
        ]),
      );
      expect(notices.filter((n) => n.userId === tl.id)).toHaveLength(1);
      expect(notices.filter((n) => n.userId === manager.id)).toEqual([]);
      const handoff = await get(
        tlCookie,
        '/notifications?unread=true&kind=JOINING_HANDOFF',
      ).expect(200);
      expect(handoff.body.items).toHaveLength(1);

      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      const id = created.body.id as string;
      expect(created.body).toMatchObject({
        status: 'SCHEDULED',
        preliminaryRemark: 'Offer accepted, joins Monday',
        finalRemark: null,
        finalRemarkBy: null,
      });

      // The recruiter edits the preliminary remark on the stage log; the joining reads the edit.
      const edited = await patch(
        recCookie,
        `/submissions/${submissionId}/stage-changes/${created.body.preliminaryRemarkChangeId}`,
        { note: 'Offer accepted, joins Tuesday', reason: 'Date moved' },
      );
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      const pending = await get(tlCookie, `/joinings/${id}`).expect(200);
      expect(pending.body.preliminaryRemark).toBe(
        'Offer accepted, joins Tuesday',
      );

      // Only the joining writers record the final remark; a Recruiter cannot.
      await patch(recCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        finalRemark: 'Joined',
      }).expect(403);
      await patch(tlCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        finalRemark: 'x'.repeat(2001),
      }).expect(400);
      const remarked = await patch(tlCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        finalRemark: 'Candidate did not report; phone off',
      }).expect(200);
      expect(remarked.body).toMatchObject({
        finalRemark: 'Candidate did not report; phone off',
        finalRemarkBy: { id: tl.id },
        finalRemarkAt: expect.any(String),
      });

      const only = async (status: string) =>
        (
          await get(
            tlCookie,
            `/joinings?submissionId=${submissionId}&status=${status}`,
          ).expect(200)
        ).body.items.map((j: { id: string }) => j.id) as string[];
      expect(await only('SCHEDULED')).toEqual([id]);

      // Dropped before Joined was ever confirmed: Not joined, not a drop after joining.
      await move(tlCookie, submissionId, 'DROPPED').expect(200);
      const notJoined = await get(tlCookie, `/joinings/${id}`).expect(200);
      expect(notJoined.body).toMatchObject({
        status: 'NOT_JOINED',
        droppedAfterJoining: false,
      });
      expect(await only('NOT_JOINED')).toEqual([id]);
      expect(await only('DROPPED')).toEqual([]);

      // Confirmed after all: Joined confirmed; a later drop is a drop after joining.
      await move(tlCookie, submissionId, 'JOINED').expect(200);
      expect(await only('JOINED')).toEqual([id]);
      await move(tlCookie, submissionId, 'DROPPED').expect(200);
      expect(await only('DROPPED')).toEqual([id]);
      expect(await only('NOT_JOINED')).toEqual([]);

      // A blank remark clears it with its writer.
      const cleared = await patch(tlCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        finalRemark: '  ',
      }).expect(200);
      expect(cleared.body).toMatchObject({
        finalRemark: null,
        finalRemarkBy: null,
        finalRemarkAt: null,
      });
    });

    it("lets a TL from another team who owns the client's onboarding read the joining and record the final remark; the team's own TL cannot write it", async () => {
      const { manager, client, submissionId, managerCookie, tlCookie } =
        await pipeline();
      // A second TL under the same Manager owns onboarding; the submission is the first TL's team's.
      const onboarder = await createDeepa('TL', manager.id);
      await prisma.client.update({
        where: { id: client.id },
        data: { onboardingOwnerId: onboarder.id },
      });
      const onboarderCookie = await sessionFor(onboarder);
      await move(managerCookie, submissionId, 'SELECTED').expect(200);
      const handoff = await prisma.notification.findMany({
        where: { userId: onboarder.id, kind: 'JOINING_HANDOFF' },
      });
      expect(handoff).toHaveLength(1);
      const created = await post(managerCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      const id = created.body.id as string;

      // The handoff's page lists the joining for the onboarding TL, and it opens.
      const pending = await get(
        onboarderCookie,
        `/joinings?status=SCHEDULED&submissionId=${submissionId}`,
      ).expect(200);
      expect(pending.body.items.map((j: { id: string }) => j.id)).toEqual([id]);
      await get(onboarderCookie, `/joinings/${id}`).expect(200);

      // The team's TL still changes the joining but not the onboarding owner's remark.
      await patch(tlCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        finalRemark: 'Joined',
      }).expect(403);
      await patch(tlCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-06',
      }).expect(200);

      const remarked = await patch(onboarderCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-06',
        finalRemark: 'Reported on day one',
      });
      expect(remarked.status, JSON.stringify(remarked.body)).toBe(200);
      expect(remarked.body.finalRemarkBy).toMatchObject({ id: onboarder.id });

      // The client's Manager may write it too; a TL of another Manager reaches nothing.
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-06',
        finalRemark: 'Reported on day one, confirmed',
      }).expect(200);
      const otherManager = await createDeepa('MANAGER');
      const stranger = await sessionFor(
        await createDeepa('TL', otherManager.id),
      );
      await get(stranger, `/joinings/${id}`).expect(404);
      await patch(stranger, `/joinings/${id}`, {
        joiningDate: '2026-01-06',
        finalRemark: 'x',
      }).expect(404);
    });
  });

  // T-2240 (D-22240, FLOW-037 access): only the onboarding person, the client's Manager and the Owner confirm Not joined
  // from Pending; T-2363 (D-22363): only the onboarding person and the Owner confirm Joined. Every other joining writer
  // gets 403 on that move, the approval of a request included.
  describe('who confirms Joined or Not joined (T-2240)', () => {
    /** A Pending joining whose onboarding person is a second TL under the Manager, not the team's TL. */
    async function pendingWithOnboarder() {
      const p = await pipeline();
      const onboarder = await createDeepa('TL', p.manager.id);
      await prisma.client.update({
        where: { id: p.client.id },
        data: { onboardingOwnerId: onboarder.id },
      });
      await move(p.managerCookie, p.submissionId, 'SELECTED').expect(200);
      const joining = await post(p.managerCookie, '/joinings', {
        submissionId: p.submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      return { ...p, onboarder, joiningId: joining.body.id as string };
    }

    const stageOf = async (id: string) =>
      (
        await prisma.submission.findUniqueOrThrow({
          where: { id },
          select: { stage: true },
        })
      ).stage;

    it('is 403 for a TL who is not the onboarding person, on the move and on the approval, and moves nothing', async () => {
      const {
        boss,
        submissionId,
        joiningId,
        tlCookie,
        managerCookie,
        recCookie,
      } = await pendingWithOnboarder();
      const notJoined = await move(tlCookie, submissionId, 'DROPPED');
      expect(notJoined.status, JSON.stringify(notJoined.body)).toBe(403);
      expect(notJoined.body.message).toBe(
        "Only the onboarding owner, the client's Manager or the Owner can confirm Not joined.",
      );
      const joined = await move(tlCookie, submissionId, 'JOINED');
      expect(joined.status, JSON.stringify(joined.body)).toBe(403);
      expect(joined.body.code).toBe('NOT_JOINING_CONFIRMER');
      expect(await stageOf(submissionId)).toBe('SELECTED');

      // The sheet hides the action from them: the joining says who decides.
      const asTl = await get(tlCookie, `/joinings/${joiningId}`).expect(200);
      expect(asTl.body.decidesOutcome).toBe(false);
      const asManager = await get(
        managerCookie,
        `/joinings/${joiningId}`,
      ).expect(200);
      expect(asManager.body.decidesOutcome).toBe(true);

      // A Recruiter's request for Joined is the same confirmation when the TL approves it.
      const asked = await post(recCookie, '/stage-change-requests', {
        submissionId,
        stage: 'JOINED',
      });
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      await post(
        tlCookie,
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(403);
      expect(await stageOf(submissionId)).toBe('SELECTED');
      // The Owner may decide the TL's Recruiter's request, and confirms.
      await post(
        await sessionFor(boss),
        `/stage-change-requests/${asked.body.id}/approve`,
      ).expect(200);
      expect(await stageOf(submissionId)).toBe('JOINED');

      // After Joined confirmed, a drop after joining and its correction back to Joined stay with every joining writer.
      await move(tlCookie, submissionId, 'DROPPED').expect(200);
      await move(tlCookie, submissionId, 'JOINED').expect(200);
    });

    it('is 403 for a TL who is not the onboarding person on Not joined back to Joined', async () => {
      const { submissionId, joiningId, tlCookie, managerCookie } =
        await pendingWithOnboarder();
      await move(managerCookie, submissionId, 'DROPPED').expect(200);
      const notJoined = await get(tlCookie, `/joinings/${joiningId}`).expect(
        200,
      );
      expect(notJoined.body.status).toBe('NOT_JOINED');

      const refused = await move(tlCookie, submissionId, 'JOINED');
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(await stageOf(submissionId)).toBe('DROPPED');

      // So may the client's Manager while a TL owns onboarding (T-2363): only the onboarding person confirms Joined.
      await move(managerCookie, submissionId, 'JOINED').expect(403);
      expect(await stageOf(submissionId)).toBe('DROPPED');
    });

    it("lets the onboarding person, the client's Manager and the Owner confirm", async () => {
      // The onboarding person (the team's TL here, `pipeline` names them) confirms Joined.
      const own = await pipeline();
      await move(own.tlCookie, own.submissionId, 'SELECTED').expect(200);
      const joining = await post(own.tlCookie, '/joinings', {
        submissionId: own.submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      expect(joining.body.decidesOutcome).toBe(true);
      await move(own.tlCookie, own.submissionId, 'JOINED').expect(200);

      // The client's Manager confirms Not joined while another TL owns onboarding.
      const byManager = await pendingWithOnboarder();
      await move(
        byManager.managerCookie,
        byManager.submissionId,
        'DROPPED',
      ).expect(200);
      const notJoined = await get(
        byManager.managerCookie,
        `/joinings/${byManager.joiningId}`,
      ).expect(200);
      expect(notJoined.body.status).toBe('NOT_JOINED');

      // The Owner confirms Joined.
      const byOwner = await pendingWithOnboarder();
      const ownerCookie = await sessionFor(byOwner.boss);
      await move(ownerCookie, byOwner.submissionId, 'JOINED').expect(200);
      expect(await stageOf(byOwner.submissionId)).toBe('JOINED');
    });
  });
});
