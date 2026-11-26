import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { ROLES, type InterviewStatus, type Stage } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

type Interview = {
  id: string;
  round: number;
  scheduledAt: string;
  status: InterviewStatus;
  location: string | null;
  interviewerName: string | null;
  notes: string | null;
  submission: { id: string; stage: Stage; candidate: { name: string } };
  createdBy: { id: string };
};
type Change = {
  fromScheduledAt: string | null;
  toScheduledAt: string;
  fromStatus: InterviewStatus | null;
  toStatus: InterviewStatus;
  note: string | null;
  changedBy: { id: string };
};
type StageChange = { fromStage: Stage | null; toStage: Stage };

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-305 (D-037): interviews, their stage side effects and the change log.
describe('Interviews (e2e)', () => {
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

  /** An Owner, a Manager with a client and open requirement, TL, recruiter, a stranger, Accounts. */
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
        createdById: boss.id,
      },
      select: { id: true },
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
    return {
      boss,
      manager,
      rec,
      requirement,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(otherRec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  /** A recruiter's candidate put forward for the branch's requirement. */
  async function submitted() {
    const b = await branch();
    const candidate = await post(b.recCookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const res = await post(b.recCookie, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: b.requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { ...b, submissionId: res.body.id as string };
  }

  async function stageLog(cookie: string, submissionId: string) {
    const res = await get(
      cookie,
      `/submissions/${submissionId}/stage-changes`,
    ).expect(200);
    return (res.body.items as StageChange[]).map((c) => c.toStage).reverse();
  }

  const iso = (offsetMs: number) =>
    new Date(Date.now() + offsetMs).toISOString();

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.permissionChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.permissionOverride.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    // A Recruiter's No show raises a drop request (T-2357, D-22357).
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

  describe('POST /interviews', () => {
    it('schedules round 1, moves the candidate to Interview scheduled and logs both (201)', async () => {
      const { recCookie, rec, submissionId } = await submitted();
      const res = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(DAY_MS),
        location: ' Room 2 ',
        interviewerName: 'Deepa',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const interview = res.body as Interview;
      expect(interview).toMatchObject({
        round: 1,
        status: 'SCHEDULED',
        location: 'Room 2',
        interviewerName: 'Deepa',
        notes: null,
        submission: { id: submissionId, stage: 'INTERVIEW_SCHEDULED' },
        createdBy: { id: rec.id },
      });
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'INTERVIEW_SCHEDULED',
      ]);
      const changes = await get(
        recCookie,
        `/interviews/${interview.id}/changes`,
      ).expect(200);
      expect(changes.body.total).toBe(1);
      expect(changes.body.items[0]).toMatchObject({
        fromScheduledAt: null,
        toStatus: 'SCHEDULED',
        fromStatus: null,
        changedBy: { id: rec.id },
      });
    });

    it('numbers rounds one after the last and accepts a past time (back-fill)', async () => {
      const { recCookie, submissionId } = await submitted();
      await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(-7 * DAY_MS),
      }).expect(201);
      const second = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(-1 * DAY_MS),
      }).expect(201);
      expect(second.body.round).toBe(2);
      const taken = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(DAY_MS),
        round: 1,
      }).expect(409);
      expect(taken.body.message).toBe(
        'Round 1 already exists for this candidate. Reschedule it instead.',
      );
    });

    it('never moves a stage backward when a later round is scheduled', async () => {
      const { recCookie, tlCookie, submissionId } = await submitted();
      await post(tlCookie, `/submissions/${submissionId}/move`, {
        stage: 'SELECTED',
      }).expect(200);
      await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(DAY_MS),
      }).expect(201);
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'SELECTED',
      ]);
    });

    it('rejects a bad body (400) and a dropped candidate (400)', async () => {
      const { recCookie, tlCookie, submissionId } = await submitted();
      const res = await post(recCookie, '/interviews', {
        submissionId: 'nope',
        // A day alone is a valid date with no time (T-2157); a time with no offset is not.
        scheduledAt: '2026-10-12T15:00:00',
      }).expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Choose a candidate from the pipeline.',
          'Enter the interview date, and the time with a time zone offset if you know it.',
        ]),
      );
      await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(DAY_MS),
        createdById: randomUUID(),
      }).expect(400);
      await post(tlCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
      }).expect(200);
      await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(DAY_MS),
      }).expect(400);
    });

    it('is a 404 for a candidate outside the caller’s scope, and 403 for Accounts', async () => {
      const { otherCookie, accountsCookie, submissionId } = await submitted();
      const body = { submissionId, scheduledAt: iso(DAY_MS) };
      await post(otherCookie, '/interviews', body).expect(404);
      await post(accountsCookie, '/interviews', body).expect(403);
      await get(accountsCookie, '/interviews').expect(403);
    });
  });

  describe('PATCH /interviews/:id', () => {
    async function scheduled() {
      const b = await submitted();
      const res = await post(b.recCookie, '/interviews', {
        submissionId: b.submissionId,
        scheduledAt: iso(DAY_MS),
      }).expect(201);
      return { ...b, interview: res.body as Interview };
    }

    it('completing advances to Interview completed and logs the change (200)', async () => {
      const { recCookie, submissionId, interview } = await scheduled();
      const res = await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(200);
      expect(res.body).toMatchObject({
        status: 'COMPLETED',
        submission: { stage: 'INTERVIEW_COMPLETED' },
      });
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'INTERVIEW_SCHEDULED',
        'INTERVIEW_COMPLETED',
      ]);
    });

    it('a no-show or other outcome needs a reason, kept in the change log (T-1714)', async () => {
      const { recCookie, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      const refused = await patch(recCookie, path, {
        status: 'NO_SHOW',
      }).expect(400);
      expect(refused.body.message).toBe(
        'Give the reason for this status, for example why the candidate did not show.',
      );
      await patch(recCookie, path, { status: 'CANCELLED', note: ' ' }).expect(
        400,
      );
      expect((await get(recCookie, path).expect(200)).body.status).toBe(
        'SCHEDULED',
      );
      await patch(recCookie, path, {
        status: 'NO_SHOW',
        note: 'Phone switched off',
      }).expect(200);
      const log = await get(recCookie, `${path}/changes`).expect(200);
      expect(log.body.items[0]).toMatchObject({
        toStatus: 'NO_SHOW',
        note: 'Phone switched off',
      });
      // Back to Scheduled needs no reason.
      await patch(recCookie, path, { status: 'SCHEDULED' }).expect(200);
    });

    it('the line-up report counts fresh and rescheduled interviews and matches the sheet (T-1648)', async () => {
      const { recCookie, submissionId, interview } = await scheduled();
      const range = `submissionId=${submissionId}`;
      const counts = () =>
        get(recCookie, `/interviews/lineup?${range}`).then((r) => r.body);
      expect(await counts()).toEqual({ fresh: 1, rescheduled: 0, total: 1 });

      await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'NO_SHOW',
        note: 'Outcome noted',
      }).expect(200);
      // A status change alone is not a reschedule.
      expect(await counts()).toEqual({ fresh: 1, rescheduled: 0, total: 1 });

      const moved = await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: iso(4 * DAY_MS),
        note: 'Candidate asked',
        rescheduleSide: 'CANDIDATE',
      }).expect(200);
      expect(moved.body.rescheduleCount).toBe(1);
      // The original day keeps its Fresh count; the moved interview is also Rescheduled (T-1723).
      expect(moved.body.originalScheduledAt).toBe(interview.scheduledAt);
      expect(await counts()).toEqual({ fresh: 1, rescheduled: 1, total: 2 });
      // The line-up's `from` and `to` are India days: the UTC date is the day before from 00:00 to 05:30 (T-1932).
      const day = (iso: string) => indiaDay(new Date(iso));
      const origDay = `from=${day(interview.scheduledAt)}&to=${day(interview.scheduledAt)}`;
      const newDay = `from=${day(moved.body.scheduledAt)}&to=${day(moved.body.scheduledAt)}`;
      const dayCounts = (q: string) =>
        get(recCookie, `/interviews/lineup?${range}&${q}`).then((r) => r.body);
      expect(await dayCounts(origDay)).toEqual({
        fresh: 1,
        rescheduled: 0,
        total: 1,
      });
      expect(await dayCounts(newDay)).toEqual({
        fresh: 0,
        rescheduled: 1,
        total: 1,
      });

      const sheet = async (lineup: string) =>
        (await get(recCookie, `/interviews?${range}&lineup=${lineup}`)).body
          .total as number;
      expect(await sheet('FRESH')).toBe(1);
      expect(await sheet('RESCHEDULED')).toBe(1);
      await get(recCookie, '/interviews?lineup=OLD').expect(400);

      // Completed and cancelled interviews leave the line-up (T-1724).
      await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'CANCELLED',
        note: 'Outcome noted',
      }).expect(200);
      expect(await counts()).toEqual({ fresh: 0, rescheduled: 0, total: 0 });
      expect(await sheet('FRESH')).toBe(0);
    });

    it('place, interviewer and notes are optional, can be set later and cleared with null (FLOW-031)', async () => {
      const { recCookie, interview } = await scheduled();
      expect(interview).toMatchObject({
        location: null,
        interviewerName: null,
        notes: null,
      });
      const path = `/interviews/${interview.id}`;
      const set = await patch(recCookie, path, {
        location: 'https://meet.example/deepa',
        interviewerName: 'Deepa',
        notes: 'Video round',
        note: 'Client sent the link',
      }).expect(200);
      expect(set.body).toMatchObject({
        location: 'https://meet.example/deepa',
        interviewerName: 'Deepa',
        notes: 'Video round',
        rescheduleCount: 0,
      });
      const cleared = await patch(recCookie, path, {
        location: null,
        interviewerName: null,
        notes: null,
        note: 'Moved to a phone round',
      }).expect(200);
      expect(cleared.body).toMatchObject({
        location: null,
        interviewerName: null,
        notes: null,
        rescheduleCount: 0,
      });
      // Editing details is not a move, but each edit is logged with its reason (T-1710).
      const log = await get(recCookie, `${path}/changes`).expect(200);
      expect(log.body.total).toBe(3);
    });

    it('a tracking edit needs a reason and keeps before, after, who, when and why (T-1710, FLOW-051)', async () => {
      const { recCookie, managerCookie, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      const refused = await patch(recCookie, path, {
        location: 'Room 2',
      }).expect(400);
      expect(refused.body.message).toBe(
        'Give the reason for changing the place, interviewer or notes.',
      );
      expect((await get(recCookie, path).expect(200)).body.location).toBeNull();
      await patch(recCookie, path, {
        location: 'Room 2',
        interviewerName: 'Deepa',
        note: 'Client confirmed the panel',
      }).expect(200);
      // The manager edits the place; the interviewer sent unchanged is not logged as edited.
      await patch(managerCookie, path, {
        location: 'Room 5',
        interviewerName: 'Deepa',
        note: 'Room 2 was booked',
      }).expect(200);
      const log = await get(recCookie, `${path}/changes`).expect(200);
      expect(log.body.total).toBe(3);
      expect(log.body.items[0]).toMatchObject({
        changedDetails: ['LOCATION'],
        fromLocation: 'Room 2',
        toLocation: 'Room 5',
        fromInterviewerName: null,
        toInterviewerName: null,
        note: 'Room 2 was booked',
        toStatus: 'SCHEDULED',
        rescheduleSide: null,
      });
      expect(log.body.items[0].changedBy.id).not.toBe(
        log.body.items[1].changedBy.id,
      );
      expect(Date.parse(log.body.items[0].createdAt)).not.toBeNaN();
      expect(log.body.items[1]).toMatchObject({
        changedDetails: ['LOCATION', 'INTERVIEWER'],
        fromLocation: null,
        toLocation: 'Room 2',
        fromInterviewerName: null,
        toInterviewerName: 'Deepa',
        note: 'Client confirmed the panel',
      });
      // A time move with a detail edit is one row carrying both.
      await patch(recCookie, path, {
        scheduledAt: iso(3 * DAY_MS),
        notes: 'Bring ID',
        note: 'Candidate asked',
        rescheduleSide: 'CANDIDATE',
      }).expect(200);
      const after = await get(recCookie, `${path}/changes`).expect(200);
      expect(after.body.items[0]).toMatchObject({
        rescheduleSide: 'CANDIDATE',
        changedDetails: ['NOTES'],
        fromNotes: null,
        toNotes: 'Bring ID',
      });
      // Out of scope: another branch's recruiter cannot edit it.
      const { otherCookie } = await scheduled();
      await patch(otherCookie, path, {
        notes: 'x',
        note: 'y',
      }).expect(404);
    });

    it('a Manager edit and a line-up move leave before, after, actor, time and reason; a reason is required (T-2305, FLOW-051)', async () => {
      const { managerCookie, manager, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      const count = () =>
        prisma.interviewChange.count({ where: { interviewId: interview.id } });
      const before = await count();
      await patch(managerCookie, path, { location: 'Hall A' }).expect(400);
      await patch(managerCookie, path, {
        scheduledAt: iso(4 * DAY_MS),
        rescheduleSide: 'CLIENT',
      }).expect(400);
      expect(await count()).toBe(before);
      const t0 = Date.now();
      await patch(managerCookie, path, {
        location: 'Hall A',
        note: 'Venue changed',
      }).expect(200);
      const to = iso(4 * DAY_MS);
      await patch(managerCookie, path, {
        scheduledAt: to,
        note: 'Client panel busy',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      const rows = await prisma.interviewChange.findMany({
        where: { interviewId: interview.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(before + 2);
      const [edit, move] = rows.slice(-2);
      expect(edit).toMatchObject({
        changedById: manager.id,
        fromLocation: null,
        toLocation: 'Hall A',
        note: 'Venue changed',
      });
      expect(edit.createdAt.getTime()).toBeGreaterThanOrEqual(t0 - 1000);
      expect(move).toMatchObject({
        changedById: manager.id,
        toScheduledAt: new Date(to),
        note: 'Client panel busy',
        rescheduleSide: 'CLIENT',
      });
      expect(move.fromScheduledAt).not.toBeNull();
      expect(move.fromScheduledAt!.getTime()).not.toBe(
        move.toScheduledAt.getTime(),
      );
      const log = await get(managerCookie, `${path}/changes`).expect(200);
      expect(log.body.items[0]).toMatchObject({
        note: 'Client panel busy',
        changedBy: { id: manager.id },
      });
    });

    it('a Recruiter whose interviews edit is revoked is refused and nothing is logged (T-2305, FLOW-051)', async () => {
      const { bossCookie, recCookie, rec, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      await http()
        .put('/api/v1/permissions')
        .set('Cookie', bossCookie)
        .set('X-Requested-With', 'fetch')
        .send({
          userId: rec.id,
          module: 'interviews',
          action: 'edit',
          effect: 'DENY',
        })
        .expect(200);
      const count = () =>
        prisma.interviewChange.count({ where: { interviewId: interview.id } });
      const before = await count();
      await patch(recCookie, path, {
        location: 'Hall B',
        note: 'Should not land',
      }).expect(403);
      await patch(recCookie, path, {
        scheduledAt: iso(5 * DAY_MS),
        note: 'Nope',
        rescheduleSide: 'CANDIDATE',
      }).expect(403);
      expect(await count()).toBe(before);
      expect((await get(recCookie, path).expect(200)).body.location).toBeNull();
    });

    it('a move needs a reason and who asked, and both are logged and shown (T-1751, Excel FLOW-033)', async () => {
      const { recCookie, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      const to = iso(3 * DAY_MS);
      const noReason = await patch(recCookie, path, { scheduledAt: to }).expect(
        400,
      );
      expect(noReason.body.message).toBe('Give the reason for the new time.');
      const noSide = await patch(recCookie, path, {
        scheduledAt: to,
        note: 'Panel busy',
      }).expect(400);
      expect(noSide.body.message).toBe(
        'Say who asked for the new time: the candidate or the client.',
      );
      await patch(recCookie, path, {
        location: 'Pune',
        rescheduleSide: 'CLIENT',
      }).expect(400);
      await patch(recCookie, path, {
        scheduledAt: to,
        note: 'Panel busy',
        rescheduleSide: 'SOMEONE',
      }).expect(400);
      // Nothing was written by the refusals.
      expect((await get(recCookie, path).expect(200)).body).toMatchObject({
        scheduledAt: interview.scheduledAt,
        rescheduleSide: null,
        rescheduleCount: 0,
      });
      const moved = await patch(recCookie, path, {
        scheduledAt: to,
        note: 'Panel busy',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      expect(moved.body).toMatchObject({
        rescheduleSide: 'CLIENT',
        rescheduleCount: 1,
      });
      const log = await get(recCookie, `${path}/changes`).expect(200);
      expect(log.body.items[0]).toMatchObject({
        note: 'Panel busy',
        rescheduleSide: 'CLIENT',
      });
      // A status change alone needs neither and keeps who asked last.
      await patch(recCookie, path, {
        status: 'NO_SHOW',
        note: 'Outcome noted',
      }).expect(200);
      const after = await get(recCookie, path).expect(200);
      expect(after.body.rescheduleSide).toBe('CLIENT');
    });

    it('the line-up breakdown by recruiter, client and job adds up to the flat counts, in scope (T-1752)', async () => {
      const b = await scheduled();
      const second = await post(b.recCookie, '/candidates', {
        name: uniqueName(),
        phone: randomPhone(),
      }).expect(201);
      await logInterested(prisma, second.body.id);
      const sub2 = await post(b.recCookie, '/submissions', {
        candidateId: second.body.id,
        requirementId: b.requirement.id,
      }).expect(201);
      const i2 = await post(b.recCookie, '/interviews', {
        submissionId: sub2.body.id,
        scheduledAt: iso(DAY_MS),
      }).expect(201);
      await patch(b.recCookie, `/interviews/${i2.body.id}`, {
        scheduledAt: iso(6 * DAY_MS),
        note: 'Candidate asked',
        rescheduleSide: 'CANDIDATE',
      }).expect(200);

      const flat = (
        await get(b.managerCookie, '/interviews/lineup').expect(200)
      ).body;
      for (const [by, label] of [
        ['RECRUITER', b.rec.name],
        ['CLIENT', undefined],
        ['JOB', undefined],
      ] as const) {
        const res = await get(
          b.managerCookie,
          `/interviews/lineup/breakdown?by=${by}`,
        ).expect(200);
        expect(res.body.by).toBe(by);
        expect(res.body).toMatchObject(flat);
        const rows = res.body.items as {
          label: string;
          fresh: number;
          rescheduled: number;
          total: number;
        }[];
        expect(rows.reduce((n, r) => n + r.total, 0)).toBe(flat.total);
        expect(rows.reduce((n, r) => n + r.fresh, 0)).toBe(flat.fresh);
        if (label) {
          expect(rows.find((r) => r.label === label)).toMatchObject({
            fresh: 2,
            rescheduled: 1,
            total: 3,
          });
        }
      }
      // The same date filters narrow it like the flat report.
      const day = indiaDay(new Date(iso(DAY_MS)));
      const ranged = await get(
        b.recCookie,
        `/interviews/lineup/breakdown?by=CLIENT&from=${day}&to=${day}`,
      ).expect(200);
      const flatRanged = await get(
        b.recCookie,
        `/interviews/lineup?from=${day}&to=${day}`,
      ).expect(200);
      expect(ranged.body).toMatchObject({
        fresh: flatRanged.body.fresh,
        rescheduled: flatRanged.body.rescheduled,
        total: flatRanged.body.total,
      });
      // Scope: a recruiter outside the branch sees none of it; the grouping is required.
      const other = await get(
        b.otherCookie,
        '/interviews/lineup/breakdown?by=RECRUITER',
      ).expect(200);
      expect(other.body.items).toEqual([]);
      await get(b.recCookie, '/interviews/lineup/breakdown').expect(400);
      await get(b.recCookie, '/interviews/lineup/breakdown?by=MONTH').expect(
        400,
      );
    });

    it('the daily and weekly line-up report matches the raw sheet rows, in scope (T-2060)', async () => {
      const b = await scheduled();
      const range = `submissionId=${b.submissionId}`;
      // Move it: Fresh stays on the first day, Rescheduled lands on the new day.
      await patch(b.recCookie, `/interviews/${b.interview.id}`, {
        scheduledAt: iso(9 * DAY_MS),
        note: 'Client asked',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      const firstDay = indiaDay(new Date(b.interview.scheduledAt));
      const newDay = indiaDay(new Date(iso(9 * DAY_MS)));
      const daily = await get(
        b.managerCookie,
        `/interviews/lineup/breakdown?by=DAY&${range}`,
      ).expect(200);
      expect(daily.body).toEqual({
        by: 'DAY',
        items: [
          { id: firstDay, label: firstDay, fresh: 1, rescheduled: 0, total: 1 },
          { id: newDay, label: newDay, fresh: 0, rescheduled: 1, total: 1 },
        ],
        fresh: 1,
        rescheduled: 1,
        total: 2,
      });
      // Each day's counts equal that day's sheet rows.
      for (const row of daily.body.items as {
        id: string;
        fresh: number;
        rescheduled: number;
      }[]) {
        const day = `${range}&from=${row.id}&to=${row.id}`;
        const fresh = await get(
          b.managerCookie,
          `/interviews?lineup=FRESH&${day}`,
        ).expect(200);
        const moved = await get(
          b.managerCookie,
          `/interviews?lineup=RESCHEDULED&${day}`,
        ).expect(200);
        expect([fresh.body.total, moved.body.total]).toEqual([
          row.fresh,
          row.rescheduled,
        ]);
      }
      const flat = (
        await get(b.managerCookie, `/interviews/lineup?${range}`).expect(200)
      ).body;
      const weekly = await get(
        b.managerCookie,
        `/interviews/lineup/breakdown?by=WEEK&${range}`,
      ).expect(200);
      expect(weekly.body).toMatchObject(flat);
      for (const row of weekly.body.items as { id: string }[]) {
        expect(new Date(`${row.id}T00:00:00Z`).getUTCDay()).toBe(1);
      }
      // A day filter narrows it like the sheet; a recruiter outside the branch sees nothing.
      const oneDay = await get(
        b.recCookie,
        `/interviews/lineup/breakdown?by=DAY&${range}&from=${newDay}&to=${newDay}`,
      ).expect(200);
      expect(oneDay.body.items).toEqual([
        { id: newDay, label: newDay, fresh: 0, rescheduled: 1, total: 1 },
      ]);
      const other = await get(
        b.otherCookie,
        `/interviews/lineup/breakdown?by=DAY&${range}`,
      ).expect(200);
      expect(other.body).toMatchObject({ items: [], total: 0 });
    });

    it('a completed interview leaves the line-up and a no-show stays, at the database (T-1724)', async () => {
      const done = await scheduled();
      const missed = await scheduled();
      const ids = [done.interview.id, missed.interview.id];
      await patch(done.recCookie, `/interviews/${done.interview.id}`, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(200);
      await patch(missed.recCookie, `/interviews/${missed.interview.id}`, {
        status: 'NO_SHOW',
        note: 'Outcome noted',
      }).expect(200);
      const lineup = (cookie: string, submissionId: string) =>
        get(cookie, `/interviews/lineup?submissionId=${submissionId}`).then(
          (r) => r.body,
        );
      expect(await lineup(done.recCookie, done.submissionId)).toEqual({
        fresh: 0,
        rescheduled: 0,
        total: 0,
      });
      expect(await lineup(missed.recCookie, missed.submissionId)).toEqual({
        fresh: 1,
        rescheduled: 0,
        total: 1,
      });
      // The sheet follows the same rule; the closed rows stay in the plain list (history).
      const sheet = await get(
        missed.recCookie,
        `/interviews?submissionId=${missed.submissionId}&lineup=FRESH`,
      );
      expect(sheet.body.total).toBe(1);
      const all = await get(
        done.recCookie,
        `/interviews?submissionId=${done.submissionId}`,
      );
      expect(all.body.total).toBe(1);
      expect(ids).toHaveLength(2);
    });

    it('a past day keeps a completed or cancelled interview, a coming day does not (T-1764, FLOW-032)', async () => {
      const past = await scheduled();
      const coming = await scheduled();
      const pastAt = new Date(Date.now() - 3 * DAY_MS);
      const comingAt = new Date(Date.now() + 3 * DAY_MS);
      await prisma.interview.update({
        where: { id: past.interview.id },
        data: {
          scheduledAt: pastAt,
          originalScheduledAt: pastAt,
          status: 'COMPLETED',
        },
      });
      await prisma.interview.update({
        where: { id: coming.interview.id },
        data: {
          scheduledAt: comingAt,
          originalScheduledAt: comingAt,
          status: 'CANCELLED',
        },
      });
      const q = (s: { submissionId: string }, at: Date) =>
        `/interviews/lineup?submissionId=${s.submissionId}&from=${indiaDay(at)}&to=${indiaDay(at)}`;
      expect((await get(past.recCookie, q(past, pastAt))).body).toEqual({
        fresh: 1,
        rescheduled: 0,
        total: 1,
      });
      expect((await get(coming.recCookie, q(coming, comingAt))).body).toEqual({
        fresh: 0,
        rescheduled: 0,
        total: 0,
      });
    });

    it('the migration backfill sets the original time from the first change-log row, else the current time (T-1723)', async () => {
      const { recCookie, interview } = await scheduled();
      await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: iso(5 * DAY_MS),
        note: 'Moved',
        rescheduleSide: 'CANDIDATE',
      }).expect(200);
      const noLog = await scheduled();
      // Simulate rows from before the column: clear it, drop the log of the second one.
      await prisma.interview.updateMany({
        where: { id: { in: [interview.id, noLog.interview.id] } },
        data: { originalScheduledAt: null },
      });
      await prisma.interviewChange.deleteMany({
        where: { interviewId: noLog.interview.id },
      });
      const sql = readFileSync(
        new URL(
          './../prisma/migrations/20261206000200_interview_original_scheduled_at/migration.sql',
          import.meta.url,
        ),
        'utf8',
      );
      const backfill = sql.slice(sql.indexOf('UPDATE'));
      // Only these two rows: the statement is the migration's, scoped by id.
      await prisma.$executeRawUnsafe(
        backfill.replace(
          /;\s*$/,
          ` WHERE i."id" IN ('${interview.id}', '${noLog.interview.id}');`,
        ),
      );
      const rows = await prisma.interview.findMany({
        where: { id: { in: [interview.id, noLog.interview.id] } },
        select: { id: true, originalScheduledAt: true, scheduledAt: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(interview.id)?.originalScheduledAt?.toISOString()).toBe(
        interview.scheduledAt,
      );
      expect(byId.get(interview.id)?.scheduledAt.toISOString()).not.toBe(
        interview.scheduledAt,
      );
      expect(byId.get(noLog.interview.id)?.originalScheduledAt).toEqual(
        byId.get(noLog.interview.id)?.scheduledAt,
      );
    });

    it('a re-done round keeps its trail: reschedule, cancel, then a new time re-opens it', async () => {
      const { recCookie, rec, submissionId, interview } = await scheduled();
      const later = iso(3 * DAY_MS);
      const moved = await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: later,
        note: 'Candidate asked for another day',
        rescheduleSide: 'CANDIDATE',
      }).expect(200);
      expect(moved.body).toMatchObject({ round: 1, status: 'SCHEDULED' });
      expect(moved.body.scheduledAt).toBe(later);

      const cancelled = await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'CANCELLED',
        note: 'Outcome noted',
      }).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      // Cancelling leaves the stage alone.
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'INTERVIEW_SCHEDULED',
      ]);

      const reopened = await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: iso(5 * DAY_MS),
        note: 'Client reopened the round',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      expect(reopened.body).toMatchObject({ round: 1, status: 'SCHEDULED' });

      const log = await get(
        recCookie,
        `/interviews/${interview.id}/changes`,
      ).expect(200);
      const items = log.body.items as Change[];
      expect(items).toHaveLength(4);
      // Newest first: re-opened, cancelled, rescheduled, scheduled.
      expect(items.map((c) => [c.fromStatus, c.toStatus])).toEqual([
        ['CANCELLED', 'SCHEDULED'],
        ['SCHEDULED', 'CANCELLED'],
        ['SCHEDULED', 'SCHEDULED'],
        [null, 'SCHEDULED'],
      ]);
      expect(items[2]).toMatchObject({
        fromScheduledAt: interview.scheduledAt,
        toScheduledAt: later,
        note: 'Candidate asked for another day',
        changedBy: { id: rec.id },
      });
    });

    it('a no show leaves the stage alone, and a detail-only edit is logged without a stage move', async () => {
      const { recCookie, submissionId, interview } = await scheduled();
      await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'NO_SHOW',
        note: 'Outcome noted',
      }).expect(200);
      const edit = await patch(recCookie, `/interviews/${interview.id}`, {
        notes: 'Call after 5',
        location: null,
        note: 'Candidate asked for an evening call',
      }).expect(200);
      expect(edit.body).toMatchObject({
        notes: 'Call after 5',
        location: null,
      });
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'INTERVIEW_SCHEDULED',
      ]);
      const log = await get(
        recCookie,
        `/interviews/${interview.id}/changes`,
      ).expect(200);
      expect(log.body.total).toBe(3);
      expect(log.body.items[0]).toMatchObject({
        changedDetails: ['NOTES'],
        toNotes: 'Call after 5',
      });
    });

    it('a completed interview cannot move to another time (400)', async () => {
      const { recCookie, interview } = await scheduled();
      await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(200);
      const res = await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: iso(2 * DAY_MS),
        note: 'Asked',
        rescheduleSide: 'CLIENT',
      }).expect(400);
      expect(res.body.message).toBe(
        'A completed interview cannot be moved to another time. Set it back to scheduled first.',
      );
    });

    it('a completed interview cannot move when the same request names Completed again (400, nothing written)', async () => {
      const { recCookie, interview } = await scheduled();
      const path = `/interviews/${interview.id}`;
      await patch(recCookie, path, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(200);
      const before = await get(recCookie, `${path}/changes`).expect(200);
      const res = await patch(recCookie, path, {
        scheduledAt: iso(2 * DAY_MS),
        note: 'Asked',
        rescheduleSide: 'CLIENT',
        status: 'COMPLETED',
      }).expect(400);
      expect(res.body.message).toBe(
        'A completed interview cannot be moved to another time. Set it back to scheduled first.',
      );
      const after = await get(recCookie, `${path}/changes`).expect(200);
      expect(after.body.total).toBe(before.body.total);
      const kept = await get(recCookie, path).expect(200);
      expect(kept.body.scheduledAt).toBe(interview.scheduledAt);
    });

    it('a dropped candidate’s interview cannot be rescheduled or set scheduled or completed (400), but can be cancelled or marked no show', async () => {
      const { recCookie, tlCookie, submissionId, interview } =
        await scheduled();
      await post(tlCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
      }).expect(200);
      const path = `/interviews/${interview.id}`;
      const refused = await patch(recCookie, path, {
        scheduledAt: iso(2 * DAY_MS),
        note: 'Asked',
        rescheduleSide: 'CLIENT',
      }).expect(400);
      expect(refused.body.message).toBe(
        'This candidate is dropped, so this interview cannot be rescheduled or set to scheduled or completed. You can still cancel it or mark a no show. To rebook a missed round, first move the candidate back to Interview scheduled.',
      );
      await patch(recCookie, path, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(400);
      // Untouched by the refusals: still scheduled at the first time, stage still Dropped.
      const unchanged = await get(recCookie, path).expect(200);
      expect(unchanged.body).toMatchObject({
        status: 'SCHEDULED',
        scheduledAt: interview.scheduledAt,
        submission: { stage: 'DROPPED' },
      });
      // Details alone are still editable, and staff can tidy up.
      await patch(recCookie, path, {
        notes: 'Dropped, left for the record',
        note: 'Kept for the record',
      }).expect(200);
      await patch(recCookie, path, {
        status: 'CANCELLED',
        note: 'Outcome noted',
      }).expect(200);
      // Re-opening a cancelled round by giving it a new time is refused too.
      await patch(recCookie, path, {
        scheduledAt: iso(3 * DAY_MS),
        note: 'Asked',
        rescheduleSide: 'CLIENT',
      }).expect(400);
      await patch(recCookie, path, {
        status: 'NO_SHOW',
        note: 'Outcome noted',
      }).expect(200);
      expect(await stageLog(recCookie, submissionId)).toEqual([
        'INTERESTED',
        'INTERVIEW_SCHEDULED',
        'DROPPED',
      ]);
    });

    it('rejects a bad body (400), an unknown id (404) and an outsider (404)', async () => {
      const { recCookie, otherCookie, interview } = await scheduled();
      await patch(recCookie, `/interviews/${interview.id}`, {
        status: 'DONE',
        round: 3,
      }).expect(400);
      await patch(recCookie, `/interviews/${interview.id}`, {
        scheduledAt: null,
      }).expect(400);
      await patch(recCookie, `/interviews/${randomUUID()}`, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(404);
      await patch(otherCookie, `/interviews/${interview.id}`, {
        status: 'COMPLETED',
        note: 'Outcome noted',
      }).expect(404);
      await get(otherCookie, `/interviews/${interview.id}`).expect(404);
    });
  });

  describe('GET /interviews', () => {
    it('TODAY lists an interview scheduled now; UPCOMING and PAST split by time', async () => {
      const { recCookie, submissionId } = await submitted();
      const now = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(0),
      }).expect(201);
      const past = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(-10 * DAY_MS),
      }).expect(201);
      const future = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(10 * DAY_MS),
      }).expect(201);
      const ids = async (query: string) => {
        const res = await get(
          recCookie,
          `/interviews?submissionId=${submissionId}&${query}`,
        ).expect(200);
        return (res.body.items as Interview[]).map((i) => i.id);
      };
      expect(await ids('when=TODAY')).toEqual([now.body.id]);
      expect(await ids('when=UPCOMING')).toEqual([future.body.id]);
      expect(await ids('when=PAST')).toEqual([now.body.id, past.body.id]);
      expect(await ids('status=CANCELLED')).toEqual([]);
      const page = await get(
        recCookie,
        `/interviews?submissionId=${submissionId}&pageSize=2&page=2`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
    });

    it('follows data scope: the owner’s TL and Manager see it, another recruiter does not', async () => {
      const { recCookie, tlCookie, managerCookie, otherCookie, submissionId } =
        await submitted();
      const created = await post(recCookie, '/interviews', {
        submissionId,
        scheduledAt: iso(0),
      }).expect(201);
      const has = async (cookie: string) => {
        const res = await get(
          cookie,
          `/interviews?submissionId=${submissionId}`,
        ).expect(200);
        return res.body.total as number;
      };
      expect(await has(tlCookie)).toBe(1);
      expect(await has(managerCookie)).toBe(1);
      expect(await has(otherCookie)).toBe(0);
      await get(tlCookie, `/interviews/${created.body.id}`).expect(200);
    });

    it('rejects a bad filter (400)', async () => {
      const { recCookie } = await submitted();
      await get(recCookie, '/interviews?when=SOON').expect(400);
      await get(recCookie, '/interviews?from=yesterday').expect(400);
      await get(recCookie, '/interviews?from=2026-02-31').expect(400);
      await get(recCookie, '/interviews?to=2026-13-45').expect(400);
      await get(recCookie, '/interviews?pageSize=500').expect(400);
    });
  });
});
