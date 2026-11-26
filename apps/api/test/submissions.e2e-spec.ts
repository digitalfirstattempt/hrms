import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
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
  stageSince: string;
  candidate: { id: string; name: string };
  requirement: { id: string; title: string; client: { name: string } };
  owner: { id: string; name: string };
};
type StageChange = {
  fromStage: Stage | null;
  toStage: Stage;
  note: string | null;
  changedBy: { id: string };
};

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** A name no other test uses, so searches only find this test's rows. */
function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-304 (D-032): pipeline stages; every move writes a stage-log row.
describe('Submissions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  function get(cookie: string, path: string) {
    return http().get(`/api/v1${path}`).set('Cookie', cookie);
  }

  function patch(cookie: string, path: string, body: object = {}) {
    return http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  function post(cookie: string, path: string, body: object = {}) {
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  /**
   * An Owner, a Manager with one client and an open requirement, the Manager's TL with a
   * recruiter assigned to it, a second recruiter outside the team and Accounts, all signed in.
   */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        // Named, so the agency default another spec file may set never changes who confirms Joined (T-2363).
        onboardingOwnerId: manager.id,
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
      select: { id: true, title: true },
    });
    return {
      boss,
      manager,
      tl,
      rec,
      otherRec,
      client,
      requirement,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(otherRec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  /** Adds a candidate through the API as this user. */
  async function addCandidate(cookie: string) {
    const res = await post(cookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; name: string };
  }

  /** A recruiter's candidate put forward for the branch's requirement. */
  async function submitted() {
    const b = await branch();
    const candidate = await addCandidate(b.recCookie);
    await logInterested(prisma, candidate.id);
    const res = await post(b.recCookie, '/submissions', {
      candidateId: candidate.id,
      requirementId: b.requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { ...b, candidate, submission: res.body as Submission };
  }

  /** Drops a submission, with its DROPPED stage-log row dated `ago` ago (the 30-day window starts there). */
  async function dropAt(submissionId: string, ago: string) {
    const row = await prisma.submission.update({
      where: { id: submissionId },
      data: { stage: 'DROPPED' },
      select: { ownerId: true, stage: true },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId, toStage: 'DROPPED' },
    });
    const log = await prisma.submissionStageChange.create({
      data: {
        submissionId,
        fromStage: 'INTERESTED',
        toStage: 'DROPPED',
        changedById: row.ownerId,
      },
      select: { id: true },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE "submission_stage_changes" SET "createdAt" = now() - interval '${ago}' WHERE "id" = $1`,
      log.id,
    );
  }

  /** A second open requirement of the same client as `requirementId`. */
  async function otherRequirement(requirementId: string) {
    const first = await prisma.requirement.findUniqueOrThrow({
      where: { id: requirementId },
      select: { clientId: true, createdById: true },
    });
    return prisma.requirement.create({
      data: {
        clientId: first.clientId,
        title: `Other ${randomUUID().slice(0, 8)}`,
        createdById: first.createdById,
      },
      select: { id: true },
    });
  }

  async function history(cookie: string, id: string) {
    const res = await get(cookie, `/submissions/${id}/stage-changes`).expect(
      200,
    );
    return res.body as { items: StageChange[]; total: number };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChangeNoteEdit.deleteMany({
      where: { stageChange: { submission: mine } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.rejectionReason.deleteMany({
      where: { label: { startsWith: 'Salary ' }, submissions: { none: {} } },
    });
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
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('duplicate guards (T-1646)', () => {
    async function secondJob(b: Awaited<ReturnType<typeof branch>>) {
      return prisma.requirement.create({
        data: {
          clientId: b.client.id,
          title: `Cook ${randomUUID().slice(0, 8)}`,
          createdById: b.manager.id,
          assignments: {
            create: { userId: b.rec.id, assignedById: b.manager.id },
          },
        },
        select: { id: true, title: true },
      });
    }

    it('tells the original recruiter and the new person’s manager when a candidate is reused, and logs both references (T-1912)', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      const codes = await prisma.requirement.findMany({
        where: { id: { in: [b.requirement.id, other.id] } },
        select: { id: true, code: true },
      });
      const ref = (id: string) =>
        `REQ-${String(codes.find((c) => c.id === id)?.code).padStart(4, '0')}`;
      // The Team Lead puts the recruiter's candidate forward on a second job.
      await logInterested(prisma, b.candidate.id);
      const res = await post(b.tlCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: other.id,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const created = res.body as Submission;

      const toOriginal = await prisma.notification.findMany({
        where: { userId: b.rec.id, kind: 'CANDIDATE_REUSED' },
      });
      expect(toOriginal).toHaveLength(1);
      expect(toOriginal[0]?.message).toContain(ref(b.requirement.id));
      expect(toOriginal[0]?.message).toContain(ref(other.id));
      const toManager = await prisma.notification.findMany({
        where: { userId: b.manager.id, kind: 'CANDIDATE_REUSED' },
      });
      expect(toManager).toHaveLength(1);
      expect(toManager[0]?.message).toContain(ref(b.requirement.id));
      expect(toManager[0]?.message).toContain(ref(other.id));
      // The person who reused is not told about their own move.
      expect(
        await prisma.notification.count({
          where: { userId: b.tl.id, kind: 'CANDIDATE_REUSED' },
        }),
      ).toBe(0);

      const log = await get(
        b.tlCookie,
        `/submissions/${created.id}/stage-changes`,
      ).expect(200);
      const first = (log.body.items as StageChange[]).at(-1);
      expect(first?.note).toContain(ref(b.requirement.id));
    });

    it('sends no reuse notice for a first application', async () => {
      const b = await submitted();
      expect(
        await prisma.notification.count({
          where: {
            kind: 'CANDIDATE_REUSED',
            userId: { in: [b.rec.id, b.manager.id, b.tl.id] },
          },
        }),
      ).toBe(0);
    });

    it('counts a live application the recruiter cannot see, with no detail (T-1725)', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      const hidden = await prisma.requirement.create({
        data: {
          clientId: b.client.id,
          title: `Hidden ${randomUUID().slice(0, 8)}`,
          createdById: b.manager.id,
        },
        select: { id: true, title: true },
      });
      await prisma.submission.create({
        data: {
          candidateId: b.candidate.id,
          requirementId: hidden.id,
          ownerId: b.otherRec.id,
          stage: 'SCREENING',
        },
      });
      const check = await get(
        b.recCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}&requirementId=${other.id}`,
      ).expect(200);
      expect(check.body.activeElsewhereHidden).toBe(1);
      const raw = JSON.stringify(check.body);
      expect(raw).not.toContain(hidden.title);
      expect(raw).not.toContain(hidden.id);
      expect(raw).not.toContain(b.client.id);
      expect(raw).not.toContain(b.client.name);
      expect(raw).not.toContain(b.otherRec.id);
      expect(raw).not.toContain(b.otherRec.name);
      expect(check.body.activeElsewhere).toHaveLength(1);
      expect(Object.keys(check.body).sort()).toEqual([
        'activeElsewhere',
        'activeElsewhereHidden',
        'alreadyOnThisJob',
        'joined',
        'lastContactOutcome',
      ]);
      expect(Object.keys(check.body.activeElsewhere[0]).sort()).toEqual([
        'id',
        'requirement',
        'stage',
      ]);
    });

    it('warns about another live job and refuses the same job again (409)', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      const check = await get(
        b.recCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}&requirementId=${other.id}`,
      ).expect(200);
      expect(check.body).toMatchObject({
        alreadyOnThisJob: false,
        joined: false,
        activeElsewhere: [
          { stage: 'INTERESTED', requirement: { id: b.requirement.id } },
        ],
        activeElsewhereHidden: 0,
      });
      const same = await get(
        b.recCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}&requirementId=${b.requirement.id}`,
      ).expect(200);
      expect(same.body).toMatchObject({
        alreadyOnThisJob: true,
        activeElsewhere: [],
      });
      await logInterested(prisma, b.candidate.id);
      await post(b.recCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: b.requirement.id,
      }).expect(409);
    });

    it('locks a joined candidate: no new application (409) and joined shows in the check', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      await prisma.submission.update({
        where: { id: b.submission.id },
        data: { stage: 'JOINED' },
      });
      const check = await get(
        b.recCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}&requirementId=${other.id}`,
      ).expect(200);
      expect(check.body).toMatchObject({ joined: true, activeElsewhere: [] });
      await logInterested(prisma, b.candidate.id);
      const res = await post(b.recCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: other.id,
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already joined/);
    });

    it('releases the joined lock once the replacement days have passed, not before (T-2055)', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      await prisma.requirement.update({
        where: { id: b.requirement.id },
        data: { replacementDays: 30 },
      });
      await prisma.submission.update({
        where: { id: b.submission.id },
        data: { stage: 'JOINED' },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: b.submission.id,
          // Joined 30 days ago: today is the last day of the replacement period.
          joiningDate: toDbDate(addDays(indiaDay(new Date()), -30)),
          createdById: b.manager.id,
        },
        select: { id: true },
      });
      const check = (requirementId: string) =>
        get(
          b.recCookie,
          `/submissions/duplicate-check?candidateId=${b.candidate.id}&requirementId=${requirementId}`,
        ).expect(200);
      expect((await check(other.id)).body.joined).toBe(true);
      await logInterested(prisma, b.candidate.id);
      await post(b.recCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: other.id,
      }).expect(409);

      // One more day back: the period ended yesterday.
      await prisma.joining.update({
        where: { id: joining.id },
        data: { joiningDate: toDbDate(addDays(indiaDay(new Date()), -31)) },
      });
      expect((await check(other.id)).body.joined).toBe(false);
      await logInterested(prisma, b.candidate.id);
      await post(b.recCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: other.id,
      }).expect(201);
    });

    it('keeps the joined lock when the job promises no replacement days (T-2055)', async () => {
      const b = await submitted();
      const other = await secondJob(b);
      await prisma.submission.update({
        where: { id: b.submission.id },
        data: { stage: 'JOINED' },
      });
      await prisma.joining.create({
        data: {
          submissionId: b.submission.id,
          joiningDate: toDbDate(addDays(indiaDay(new Date()), -400)),
          createdById: b.manager.id,
        },
      });
      await logInterested(prisma, b.candidate.id);
      await post(b.recCookie, '/submissions', {
        candidateId: b.candidate.id,
        requirementId: other.id,
      }).expect(409);
    });

    it('is 400 for a candidate outside the caller’s scope and 403 for Accounts', async () => {
      const b = await submitted();
      await get(
        b.otherCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}`,
      ).expect(400);
      await get(
        b.accountsCookie,
        `/submissions/duplicate-check?candidateId=${b.candidate.id}`,
      ).expect(403);
    });
  });

  describe('POST /submissions', () => {
    it('a recruiter puts their candidate forward at Interested and the first move is logged (201)', async () => {
      const {
        rec,
        manager,
        candidate,
        requirement,
        client,
        submission,
        recCookie,
      } = await submitted();
      expect(submission).toEqual({
        id: expect.any(String),
        stage: 'INTERESTED',
        status: null,
        rejectionReason: null,
        stageSince: expect.any(String),
        createdAt: expect.any(String),
        candidate: {
          id: candidate.id,
          code: expect.any(Number),
          name: candidate.name,
          currentCompany: null,
          // Staff-sourced, so no vendor (T-2359).
          vendor: null,
        },
        requirement: {
          id: requirement.id,
          code: expect.any(Number),
          title: requirement.title,
          client: { id: client.id, name: client.name },
        },
        owner: { id: rec.id, name: 'Deepa' },
        pendingRequest: null,
        // The client's onboarding owner confirms Joined; a Recruiter asks them (T-2363, D-22363).
        joiningConfirmer: { id: manager.id, name: 'Deepa' },
        confirmsJoined: false,
      });
      const log = await history(recCookie, submission.id);
      expect(log.total).toBe(1);
      expect(log.items[0]).toMatchObject({
        fromStage: null,
        toStage: 'INTERESTED',
        changedBy: { id: rec.id },
      });
    });

    it('needs the latest contact to be Interested; the check shows the outcome (T-2057)', async () => {
      const b = await branch();
      const candidate = await addCandidate(b.recCookie);
      const body = {
        candidateId: candidate.id,
        requirementId: b.requirement.id,
      };
      const check = () =>
        http()
          .get(
            `/api/v1/submissions/duplicate-check?candidateId=${candidate.id}&requirementId=${b.requirement.id}`,
          )
          .set('Cookie', b.recCookie)
          .expect(200);
      const contact = (outcome: string, note?: string) =>
        post(b.recCookie, `/candidates/${candidate.id}/contacts`, {
          channel: 'CALL',
          outcome,
          note,
        }).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(201));

      expect((await check()).body.lastContactOutcome).toBeNull();
      const none = await post(b.recCookie, '/submissions', body);
      expect(none.status).toBe(409);
      expect(none.body.message).toBe(
        'Log a contact with the outcome Interested before adding this candidate to a job. No contact is logged yet.',
      );

      await contact('CONTACTED', 'Will think it over');
      const contacted = await post(b.recCookie, '/submissions', body);
      expect(contacted.status).toBe(409);
      expect(contacted.body.message).toBe(
        'Log a contact with the outcome Interested before adding this candidate to a job. The last contact was Connected.',
      );
      expect(
        await prisma.submission.count({ where: { candidateId: candidate.id } }),
      ).toBe(0);

      await contact('INTERESTED');
      expect((await check()).body.lastContactOutcome).toBe('INTERESTED');
      const ok = await post(b.recCookie, '/submissions', body);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    });

    it('goes by the latest contact: Interested then Not interested is refused (T-2057)', async () => {
      const b = await branch();
      const candidate = await addCandidate(b.recCookie);
      await logInterested(prisma, candidate.id);
      // Later than the Interested row, whatever the clock says.
      await prisma.candidateContact.create({
        data: {
          candidateId: candidate.id,
          contactedById: b.rec.id,
          channel: 'CALL',
          outcome: 'NOT_INTERESTED',
          createdAt: new Date(Date.now() + 60_000),
        },
      });
      const res = await post(b.recCookie, '/submissions', {
        candidateId: candidate.id,
        requirementId: b.requirement.id,
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toContain(
        'The last contact was Not interested.',
      );
    });

    it('rejects a bad body (400)', async () => {
      const { recCookie } = await branch();
      const res = await post(recCookie, '/submissions', {
        candidateId: 'nope',
      }).expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Choose a candidate.',
          'Choose a requirement.',
        ]),
      );
      await post(recCookie, '/submissions', {
        candidateId: randomUUID(),
        requirementId: randomUUID(),
        ownerId: randomUUID(),
      }).expect(400);
    });

    it('refuses a candidate or requirement outside the caller’s scope (400)', async () => {
      const { recCookie, otherCookie, requirement } = await branch();
      const candidate = await addCandidate(recCookie);
      const otherCandidate = await addCandidate(otherCookie);
      // Another recruiter's candidate.
      await logInterested(prisma, candidate.id);
      const theirs = await post(otherCookie, '/submissions', {
        candidateId: candidate.id,
        requirementId: requirement.id,
      }).expect(400);
      expect(theirs.body.message).toBe('Choose one of your candidates.');
      // A requirement they are not assigned to.
      await logInterested(prisma, otherCandidate.id);
      const notAssigned = await post(otherCookie, '/submissions', {
        candidateId: otherCandidate.id,
        requirementId: requirement.id,
      }).expect(400);
      expect(notAssigned.body.message).toBe(
        'Choose a requirement you work on.',
      );
    });

    it('refuses a requirement that is not open (400)', async () => {
      const { recCookie, requirement } = await branch();
      const candidate = await addCandidate(recCookie);
      await prisma.requirement.update({
        where: { id: requirement.id },
        data: { status: 'ON_HOLD' },
      });
      await logInterested(prisma, candidate.id);
      const res = await post(recCookie, '/submissions', {
        candidateId: candidate.id,
        requirementId: requirement.id,
      }).expect(400);
      expect(res.body.message).toBe('This requirement is not open.');
    });

    it('refuses a requirement whose client is archived (400), and no submission is written', async () => {
      const { recCookie, bossCookie, client, requirement } = await branch();
      const candidate = await addCandidate(recCookie);
      await post(bossCookie, `/clients/${client.id}/archive`).expect(200);
      // The requirement itself is still open and not archived: only its client is.
      const row = await prisma.requirement.findUniqueOrThrow({
        where: { id: requirement.id },
        select: { status: true, archivedAt: true },
      });
      expect(row).toEqual({ status: 'OPEN', archivedAt: null });
      for (const cookie of [recCookie, bossCookie]) {
        await logInterested(prisma, candidate.id);
        const res = await post(cookie, '/submissions', {
          candidateId: candidate.id,
          requirementId: requirement.id,
        }).expect(400);
        expect(res.body.message).toBe('This job’s client is archived.');
      }
      expect(
        await prisma.submission.count({ where: { candidateId: candidate.id } }),
      ).toBe(0);
    });

    it('refuses the same candidate twice for one requirement (409)', async () => {
      const { candidate, requirement, bossCookie } = await submitted();
      await logInterested(prisma, candidate.id);
      const res = await post(bossCookie, '/submissions', {
        candidateId: candidate.id,
        requirementId: requirement.id,
      }).expect(409);
      expect(res.body.message).toBe(
        'This candidate is already in the pipeline for this requirement.',
      );
    });

    it('keeps the same job blocked for 30 days after a drop, then allows it again (T-1727)', async () => {
      const { candidate, requirement, bossCookie, submission } =
        await submitted();
      await dropAt(submission.id, '0 days');
      const body = {
        candidateId: candidate.id,
        requirementId: requirement.id,
      };
      await logInterested(prisma, body.candidateId);
      await post(bossCookie, '/submissions', body).expect(409);
      const check = await get(
        bossCookie,
        `/submissions/duplicate-check?candidateId=${candidate.id}&requirementId=${requirement.id}`,
      ).expect(200);
      expect(check.body.alreadyOnThisJob).toBe(true);

      // 29 days after the drop is still blocked; an edit of the row does not move the date.
      await dropAt(submission.id, '29 days');
      await prisma.$executeRaw`UPDATE "submissions" SET "updatedAt" = now() WHERE "id" = ${submission.id}`;
      await logInterested(prisma, body.candidateId);
      await post(bossCookie, '/submissions', body).expect(409);

      await dropAt(submission.id, '30 days 1 hour');
      // A fresh edit of the dropped row does not extend the block.
      await prisma.$executeRaw`UPDATE "submissions" SET "updatedAt" = now() WHERE "id" = ${submission.id}`;
      await logInterested(prisma, body.candidateId);
      const again = await post(bossCookie, '/submissions', body).expect(201);
      expect(again.body.id).not.toBe(submission.id);
      // The new standing row blocks a third, and the old dropped one stays as history.
      await logInterested(prisma, body.candidateId);
      await post(bossCookie, '/submissions', body).expect(409);
      expect(
        await prisma.submission.count({ where: { candidateId: candidate.id } }),
      ).toBe(2);
    });

    it('refuses a retry after the window when the candidate has joined another job (T-1727)', async () => {
      const { candidate, requirement, bossCookie, submission } =
        await submitted();
      await dropAt(submission.id, '31 days');
      await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: (await otherRequirement(requirement.id)).id,
          ownerId: (
            await prisma.submission.findUniqueOrThrow({
              where: { id: submission.id },
              select: { ownerId: true },
            })
          ).ownerId,
          stage: 'JOINED',
        },
      });
      await logInterested(prisma, candidate.id);
      const res = await post(bossCookie, '/submissions', {
        candidateId: candidate.id,
        requirementId: requirement.id,
      }).expect(409);
      expect(res.body.message).toBe(
        'This candidate has already joined, so they cannot be put forward again.',
      );
    });

    it('is closed to Accounts (403)', async () => {
      const { accountsCookie } = await branch();
      await post(accountsCookie, '/submissions', {
        candidateId: randomUUID(),
        requirementId: randomUUID(),
      }).expect(403);
      await get(accountsCookie, '/submissions').expect(403);
    });
  });

  describe('GET /submissions/:id/earlier-attempts (T-1754, FLOW-023)', () => {
    it('a retry after 30 days shows the earlier rejection reason and remarks; before that the API answers 409', async () => {
      const { candidate, requirement, bossCookie, otherCookie, submission } =
        await submitted();
      const reason = await prisma.rejectionReason.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          label: `Salary ${randomUUID().slice(0, 6)}`,
          vendorFeedback: 'Not a fit',
        },
        select: { id: true, label: true },
      });
      await dropAt(submission.id, '5 days');
      await prisma.submissionStageChange.updateMany({
        where: { submissionId: submission.id, toStage: 'DROPPED' },
        data: { note: 'Wanted more pay' },
      });
      await prisma.submission.update({
        where: { id: submission.id },
        data: { rejectionReasonId: reason.id },
      });
      const body = { candidateId: candidate.id, requirementId: requirement.id };
      await logInterested(prisma, body.candidateId);
      await post(bossCookie, '/submissions', body).expect(409);

      await dropAt(submission.id, '31 days');
      await logInterested(prisma, body.candidateId);
      const again = await post(bossCookie, '/submissions', body).expect(201);
      const path = `/submissions/${again.body.id}/earlier-attempts`;

      const res = await get(bossCookie, path).expect(200);
      const dropped = res.body.items.find(
        (i: { toStage: string }) => i.toStage === 'DROPPED',
      );
      expect(dropped).toMatchObject({
        submissionId: submission.id,
        attemptRejectionReason: reason.label,
      });
      expect(
        res.body.items.every(
          (i: { submissionId: string }) => i.submissionId === submission.id,
        ),
      ).toBe(true);
      // The new submission's own log is not part of it.
      expect(res.body.total).toBe(res.body.items.length);

      // A Recruiter outside the earlier attempt's scope sees none of it (and a stranger 404s).
      await get(otherCookie, path).expect(404);
      // The first submission has no earlier attempt.
      const first = await get(
        bossCookie,
        `/submissions/${submission.id}/earlier-attempts`,
      ).expect(200);
      expect(first.body.total).toBe(0);
    });
  });

  describe('POST /submissions/:id/move', () => {
    it('a candidate can be moved between stages, and every move is logged', async () => {
      const { rec, manager, submission, recCookie, managerCookie } =
        await submitted();
      const path = `/submissions/${submission.id}/move`;

      const screened = await post(recCookie, path, {
        stage: 'SCREENING',
        note: '  Spoke on the phone. ',
      }).expect(200);
      expect(screened.body).toMatchObject({ stage: 'SCREENING' });
      expect(
        new Date((screened.body as Submission).stageSince).getTime(),
      ).toBeGreaterThanOrEqual(new Date(submission.stageSince).getTime());

      // The Manager of the client may move it too; a move back is allowed.
      await post(managerCookie, path, { stage: 'INTERESTED' }).expect(200);

      // Joined needs a joining row first (T-432, D-095): select, give a date, then join. A Recruiter's move
      // to Selected or Joined is a request (T-800), so the Manager moves here.
      await post(managerCookie, path, { stage: 'SELECTED' }).expect(200);
      await post(managerCookie, '/joinings', {
        submissionId: submission.id,
        joiningDate: '2031-03-03',
      }).expect(201);
      await post(managerCookie, path, { stage: 'JOINED', note: '' }).expect(
        200,
      );

      const log = await history(recCookie, submission.id);
      expect(log.total).toBe(5);
      expect(
        log.items.map((c) => [c.fromStage, c.toStage, c.changedBy.id, c.note]),
      ).toEqual([
        ['SELECTED', 'JOINED', manager.id, null],
        ['INTERESTED', 'SELECTED', manager.id, null],
        ['SCREENING', 'INTERESTED', manager.id, null],
        ['INTERESTED', 'SCREENING', rec.id, 'Spoke on the phone.'],
        [null, 'INTERESTED', rec.id, null],
      ]);
    });

    it('a direct move to Joined tells the owner, their Team Lead and the Owner, not the mover (T-911), and joining again tells them again', async () => {
      const { boss, manager, tl, rec, submission, managerCookie, client } =
        await submitted();
      const path = `/submissions/${submission.id}/move`;
      await post(managerCookie, path, { stage: 'SELECTED' }).expect(200);
      await post(managerCookie, '/joinings', {
        submissionId: submission.id,
        joiningDate: '2031-03-03',
      }).expect(201);
      const notices = async (user: typeof boss) =>
        (
          (
            await get(
              await sessionFor(user),
              '/notifications?kind=CANDIDATE_JOINED',
            ).expect(200)
          ).body.items as { message: string }[]
        ).filter((n) => n.message.includes(submission.candidate.name));
      await post(managerCookie, path, { stage: 'JOINED' }).expect(200);
      for (const user of [rec, tl, boss]) {
        const [notice, ...rest] = await notices(user);
        expect(rest).toHaveLength(0);
        expect(notice?.message).toBe(
          `${manager.name} marked ${submission.candidate.name} as joined at ${client.name}.`,
        );
      }
      expect(await notices(manager)).toHaveLength(0);
      // Leaving Joined and joining again is a new fact: everyone is told a second time (D-160).
      await post(managerCookie, path, { stage: 'SELECTED' }).expect(200);
      await post(managerCookie, path, { stage: 'JOINED' }).expect(200);
      for (const user of [rec, tl, boss]) {
        expect(await notices(user)).toHaveLength(2);
      }
    });

    it('refuses a move to Joined while the submission has no joining row (400), whatever the stage', async () => {
      const { submission, recCookie, managerCookie } = await submitted();
      const path = `/submissions/${submission.id}/move`;

      for (const stage of ['SELECTED', 'INTERESTED'] as const) {
        const refused = await post(managerCookie, path, {
          stage: 'JOINED',
        }).expect(400);
        expect(refused.body.message).toBe('Set the joining date first.');
        const row = await prisma.submission.findUniqueOrThrow({
          where: { id: submission.id },
          select: { stage: true },
        });
        // Nothing moved; the log count below shows nothing was logged either.
        expect(row.stage).toBe(
          stage === 'SELECTED' ? 'INTERESTED' : 'SELECTED',
        );
        await post(managerCookie, path, { stage }).expect(200);
      }
      const log = await history(recCookie, submission.id);
      expect(log.total).toBe(3);
      expect(log.items.map((c) => c.toStage)).toEqual([
        'INTERESTED',
        'SELECTED',
        'INTERESTED',
      ]);
    });

    it('rejects an unknown stage, the current stage and a long note (400)', async () => {
      const { submission, recCookie } = await submitted();
      const path = `/submissions/${submission.id}/move`;
      const bad = await post(recCookie, path, { stage: 'HIRED' }).expect(400);
      expect(bad.body.message).toEqual(['Choose a valid stage.']);
      const same = await post(recCookie, path, {
        stage: 'INTERESTED',
      }).expect(400);
      expect(same.body.message).toBe(
        'This candidate is already at Interested.',
      );
      await post(recCookie, path, {
        stage: 'SCREENING',
        note: 'x'.repeat(501),
      }).expect(400);
      await post(recCookie, '/submissions/not-a-uuid/move', {
        stage: 'SCREENING',
      }).expect(400);
      expect((await history(recCookie, submission.id)).total).toBe(1);
    });

    it('is a 404 outside the caller’s scope, and 403 for Accounts', async () => {
      const { submission, otherCookie, accountsCookie, recCookie } =
        await submitted();
      const path = `/submissions/${submission.id}/move`;
      await post(otherCookie, path, { stage: 'SCREENING' }).expect(404);
      await get(otherCookie, `/submissions/${submission.id}`).expect(404);
      await get(
        otherCookie,
        `/submissions/${submission.id}/stage-changes`,
      ).expect(404);
      await post(accountsCookie, path, { stage: 'SCREENING' }).expect(403);
      expect((await history(recCookie, submission.id)).total).toBe(1);
    });
  });

  // T-1640: a stage-log remark can be edited; every edit keeps the old text, editor, time and reason.
  describe('PATCH /submissions/:id/stage-changes/:changeId (remark history)', () => {
    it('keeps every edit with who, when and why', async () => {
      const {
        rec,
        manager,
        submission,
        recCookie,
        managerCookie,
        otherCookie,
      } = await submitted();
      await post(recCookie, `/submissions/${submission.id}/move`, {
        stage: 'SCREENING',
        note: 'Spoke on the phone',
      }).expect(200);
      const log = await history(recCookie, submission.id);
      const row = log.items[0] as StageChange & {
        id: string;
        editCount: number;
      };
      expect(row.editCount).toBe(0);
      const path = `/submissions/${submission.id}/stage-changes/${row.id}`;

      const first = await patch(recCookie, path, {
        note: ' Spoke twice ',
        reason: 'Added the second call',
      }).expect(200);
      expect(first.body).toMatchObject({ note: 'Spoke twice', editCount: 1 });
      await patch(managerCookie, path, {
        note: '',
        reason: 'Remark was wrong',
      }).expect(200);

      const edits = await get(recCookie, `${path}/edits`).expect(200);
      expect(edits.body.total).toBe(2);
      expect(edits.body.items[0]).toMatchObject({
        previousNote: 'Spoke twice',
        newNote: null,
        reason: 'Remark was wrong',
        editedBy: { id: manager.id },
      });
      expect(edits.body.items[1]).toMatchObject({
        previousNote: 'Spoke on the phone',
        newNote: 'Spoke twice',
        reason: 'Added the second call',
        editedBy: { id: rec.id },
      });
      const after = await history(recCookie, submission.id);
      expect(after.items[0]).toMatchObject({ note: null, editCount: 2 });

      // A reason is required, an unchanged remark is refused, outside scope is 404.
      await patch(recCookie, path, { note: 'x' }).expect(400);
      await patch(recCookie, path, { note: 'x', reason: '  ' }).expect(400);
      await patch(recCookie, path, { note: null, reason: 'same' }).expect(400);
      await patch(otherCookie, path, { note: 'y', reason: 'no' }).expect(404);
      await get(otherCookie, `${path}/edits`).expect(404);
      await patch(
        recCookie,
        `/submissions/${submission.id}/stage-changes/${randomUUID()}`,
        {
          note: 'y',
          reason: 'no',
        },
      ).expect(404);
    });
  });

  describe('GET /submissions', () => {
    it('lists one stage of the board in scope; the TL sees the team’s, others nothing', async () => {
      const { submission, candidate, recCookie, tlCookie, otherCookie } =
        await submitted();
      const query = `?stage=INTERESTED&q=${encodeURIComponent(candidate.name)}`;

      for (const cookie of [recCookie, tlCookie]) {
        const res = await get(cookie, `/submissions${query}`).expect(200);
        expect(res.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
        expect(res.body.items[0].id).toBe(submission.id);
      }
      const other = await get(otherCookie, `/submissions${query}`).expect(200);
      expect(other.body.total).toBe(0);

      const screening = await get(
        recCookie,
        `/submissions?stage=SCREENING&q=${encodeURIComponent(candidate.name)}`,
      ).expect(200);
      expect(screening.body.total).toBe(0);
    });

    it('hides a submission whose candidate is archived', async () => {
      const { submission, candidate, recCookie } = await submitted();
      await post(recCookie, `/candidates/${candidate.id}/archive`).expect(200);
      const res = await get(
        recCookie,
        `/submissions?q=${encodeURIComponent(candidate.name)}`,
      ).expect(200);
      expect(res.body.total).toBe(0);
      await post(recCookie, `/submissions/${submission.id}/move`, {
        stage: 'SCREENING',
      }).expect(404);
    });

    it('lists one candidate\u2019s submissions with candidateId (T-038)', async () => {
      const { submission, candidate, recCookie, otherCookie } =
        await submitted();
      const res = await get(
        recCookie,
        `/submissions?candidateId=${candidate.id}`,
      ).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].id).toBe(submission.id);

      const none = await get(
        recCookie,
        `/submissions?candidateId=${randomUUID()}`,
      ).expect(200);
      expect(none.body.total).toBe(0);
      // Scope still applies: someone who can't see the submission gets nothing for it.
      const other = await get(
        otherCookie,
        `/submissions?candidateId=${candidate.id}`,
      ).expect(200);
      expect(other.body.total).toBe(0);
    });

    it('rejects a bad query (400)', async () => {
      const { recCookie } = await branch();
      await get(recCookie, '/submissions?stage=HIRED').expect(400);
      await get(recCookie, '/submissions?candidateId=nope').expect(400);
      await get(recCookie, '/submissions?pageSize=1000').expect(400);
    });
  });
});
