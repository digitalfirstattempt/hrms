import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  logInterested,
  rewriteLog,
} from './helpers.js';

const MINUTE_MS = 60 * 1000;
const LEAD_KEY = 'interviews.reminderLeadMinutes';

type Item = {
  id: string;
  kind: string;
  message: string;
  readAt: string | null;
};

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-770 (D-104, F-034): the in-app reminder 30 minutes before a scheduled interview.
describe('Interview reminders (e2e)', () => {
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
  const iso = (offsetMin: number) =>
    new Date(Date.now() + offsetMin * MINUTE_MS).toISOString();

  /** The reminders a person has, after the bell check that raises them. */
  async function reminders(cookie: string): Promise<Item[]> {
    await get(cookie, '/notifications/unread-count').expect(200);
    const res = await get(
      cookie,
      '/notifications?kind=INTERVIEW_REMINDER',
    ).expect(200);
    return res.body.items as Item[];
  }

  /** A Manager, a TL with a recruiter, a recruiter outside the team, and an open requirement. */
  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', manager.id);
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
        assignments: {
          create: [rec, otherRec].map((u: TestUser) => ({
            userId: u.id,
            assignedById: manager.id,
          })),
        },
      },
      select: { id: true },
    });
    return {
      boss,
      manager,
      tl,
      rec,
      otherRec,
      requirement,
      clientName: (
        await prisma.client.findUniqueOrThrow({
          where: { id: client.id },
          select: { name: true },
        })
      ).name,
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(otherRec),
    };
  }

  /** A candidate of `cookie`'s owner put forward for the requirement; returns the submission id. */
  async function submit(cookie: string, requirementId: string) {
    const candidate = await send('post', cookie, '/candidates', {
      name: `Deepa ${randomUUID().slice(0, 8)}`,
      phone: randomPhone(),
    }).expect(201);
    await logInterested(prisma, candidate.body.id);
    const submission = await send('post', cookie, '/submissions', {
      candidateId: candidate.body.id,
      requirementId,
    }).expect(201);
    return {
      submissionId: submission.body.id as string,
      candidateId: candidate.body.id as string,
      candidateName: candidate.body.name as string,
    };
  }

  async function schedule(
    cookie: string,
    submissionId: string,
    minutesAhead: number,
  ) {
    const res = await send('post', cookie, '/interviews', {
      submissionId,
      scheduledAt: iso(minutesAhead),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  const setLead = (cookie: string, value: number) =>
    http()
      .put(`/api/v1/settings/app/${LEAD_KEY}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ value });
  const resetLead = async () => {
    await prisma.appSetting.deleteMany({ where: { key: LEAD_KEY } });
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: LEAD_KEY, changedById: { in: userIds } },
    });
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Start from the default whatever an earlier run left.
    await resetLead();
  });

  afterAll(async () => {
    await resetLead();
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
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

  it('an interview 30 minutes away reminds its recruiter and their Team Lead once, and nobody else', async () => {
    const t = await team();
    const { submissionId, candidateName } = await submit(
      t.recCookie,
      t.requirement.id,
    );
    await schedule(t.recCookie, submissionId, 30);

    const [forRec] = await reminders(t.recCookie);
    const [forTl] = await reminders(t.tlCookie);
    for (const item of [forRec, forTl]) {
      expect(item).toMatchObject({ kind: 'INTERVIEW_REMINDER', readAt: null });
      expect(item.message).toMatch(
        new RegExp(
          `^Interview at \\d{1,2}:\\d{2} [ap]m: ${candidateName} for Telecaller [0-9a-f]{8} \\(${t.clientName}\\), round 1\\.$`,
        ),
      );
    }
    expect(await reminders(t.managerCookie)).toEqual([]);
    expect(await reminders(t.otherCookie)).toEqual([]);
  });

  it('a reload, a second tab and parallel checks never raise a second', async () => {
    const t = await team();
    const { submissionId } = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, submissionId, 20);

    await Promise.all(
      Array.from({ length: 6 }, () =>
        get(t.recCookie, '/notifications/unread-count').expect(200),
      ),
    );
    await Promise.all(
      Array.from({ length: 3 }, () => get(t.recCookie, '/notifications')),
    );
    expect(await reminders(t.recCookie)).toHaveLength(1);
    expect(
      (await get(t.recCookie, '/notifications/unread-count')).body,
    ).toEqual({ count: 1 });
    expect(await reminders(t.tlCookie)).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { userId: { in: [t.rec.id, t.tl.id] } },
      }),
    ).toBe(2);
  });

  it('a read reminder is not raised again, and an interview that moves after its reminder does not remind again', async () => {
    const t = await team();
    const { submissionId } = await submit(t.recCookie, t.requirement.id);
    const interviewId = await schedule(t.recCookie, submissionId, 10);
    const [first] = await reminders(t.recCookie);
    await send('post', t.recCookie, `/notifications/${first.id}/read`).expect(
      200,
    );
    await send('patch', t.recCookie, `/interviews/${interviewId}`, {
      scheduledAt: iso(25),
      note: 'Asked',
      rescheduleSide: 'CANDIDATE',
    }).expect(200);

    expect(await reminders(t.recCookie)).toHaveLength(1);
    expect(
      (await get(t.recCookie, '/notifications/unread-count')).body,
    ).toEqual({ count: 0 });
  });

  it('raises none for an interview outside the lead time, already started or not scheduled', async () => {
    const t = await team();
    const far = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, far.submissionId, 45);
    const started = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, started.submissionId, -5);
    const cancelled = await submit(t.recCookie, t.requirement.id);
    const cancelledId = await schedule(t.recCookie, cancelled.submissionId, 20);
    await send('patch', t.recCookie, `/interviews/${cancelledId}`, {
      status: 'CANCELLED',
      note: 'Outcome noted',
    }).expect(200);
    const noShow = await submit(t.recCookie, t.requirement.id);
    const noShowId = await schedule(t.recCookie, noShow.submissionId, 20);
    await send('patch', t.recCookie, `/interviews/${noShowId}`, {
      status: 'NO_SHOW',
      note: 'Outcome noted',
    }).expect(200);

    expect(await reminders(t.recCookie)).toEqual([]);
    expect(await reminders(t.tlCookie)).toEqual([]);
  });

  it('raises none for a dropped candidate or an archived candidate', async () => {
    const t = await team();
    const dropped = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, dropped.submissionId, 20);
    await send(
      'post',
      t.tlCookie,
      `/submissions/${dropped.submissionId}/move`,
      {
        stage: 'DROPPED',
      },
    ).expect(200);
    const archived = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, archived.submissionId, 20);
    await prisma.candidate.update({
      where: { id: archived.candidateId },
      data: { archivedAt: new Date() },
    });

    expect(await reminders(t.recCookie)).toEqual([]);
    expect(await reminders(t.tlCookie)).toEqual([]);
  });

  it('a Team Lead is told about their own team only, and each interview has its own reminder', async () => {
    const t = await team();
    const mine = await submit(t.recCookie, t.requirement.id);
    const theirs = await submit(t.otherCookie, t.requirement.id);
    await schedule(t.recCookie, mine.submissionId, 15);
    await schedule(t.otherCookie, theirs.submissionId, 15);
    const second = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, second.submissionId, 25);

    expect(await reminders(t.tlCookie)).toHaveLength(2);
    expect(await reminders(t.recCookie)).toHaveLength(2);
    const other = await reminders(t.otherCookie);
    expect(other).toHaveLength(1);
    expect(other[0].message).toContain(theirs.candidateName);
  });

  it('filters by kind, rejects an unknown kind (400) and needs a session (401)', async () => {
    const t = await team();
    const { submissionId } = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, submissionId, 20);
    await prisma.notification.create({
      data: { userId: t.rec.id, kind: 'MEETING_INVITED', message: 'Invite' },
    });

    expect(await reminders(t.recCookie)).toHaveLength(1);
    const all = await get(t.recCookie, '/notifications').expect(200);
    expect(all.body.total).toBe(2);
    const bad = await get(t.recCookie, '/notifications?kind=NOPE').expect(400);
    expect(bad.body.message).toContain(
      'Choose a notification kind from the list.',
    );
    await http()
      .get('/api/v1/notifications?kind=INTERVIEW_REMINDER')
      .expect(401);
  });

  it("the Owner's lead time setting moves the window, with one audit row per change (T-789)", async () => {
    const t = await team();
    const bossCookie = await sessionFor(t.boss);
    const { submissionId } = await submit(t.recCookie, t.requirement.id);
    await schedule(t.recCookie, submissionId, 45);
    expect(await reminders(t.recCookie)).toEqual([]);

    try {
      // Only the Owner writes it, and a value outside the range is refused.
      await setLead(t.managerCookie, 60).expect(403);
      await setLead(bossCookie, 1).expect(400);
      expect(
        await prisma.appSettingChange.count({
          where: { settingKey: LEAD_KEY },
        }),
      ).toBe(0);

      await setLead(bossCookie, 60).expect(200);
      expect(await reminders(t.recCookie)).toHaveLength(1);
      expect(await reminders(t.tlCookie)).toHaveLength(1);
      expect(
        await prisma.appSettingChange.findMany({
          where: { settingKey: LEAD_KEY },
          select: { fromValue: true, toValue: true, changedById: true },
        }),
      ).toEqual([{ fromValue: 30, toValue: 60, changedById: t.boss.id }]);

      // Shorter again: an interview 45 minutes out is no longer inside the window.
      await setLead(bossCookie, 10).expect(200);
      const later = await submit(t.recCookie, t.requirement.id);
      await schedule(t.recCookie, later.submissionId, 20);
      expect(await reminders(t.recCookie)).toHaveLength(1);
    } finally {
      await resetLead();
    }
  });

  // T-1751 (Excel FLOW-033): the next-day reminder for a rescheduled interview.
  describe('next-day follow-up of a rescheduled interview', () => {
    const followUps = async (cookie: string) => {
      await get(cookie, '/notifications/unread-count').expect(200);
      const res = await get(
        cookie,
        '/notifications?kind=INTERVIEW_RESCHEDULE_FOLLOW_UP',
      ).expect(200);
      return res.body.items as Item[];
    };

    async function rescheduled(t: Awaited<ReturnType<typeof team>>) {
      const { submissionId, candidateName } = await submit(
        t.recCookie,
        t.requirement.id,
      );
      const interviewId = await schedule(
        t.recCookie,
        submissionId,
        2 * 24 * 60,
      );
      await send('patch', t.recCookie, `/interviews/${interviewId}`, {
        scheduledAt: iso(3 * 24 * 60),
        note: 'Panel busy',
        rescheduleSide: 'CLIENT',
      }).expect(200);
      return { interviewId, candidateName };
    }

    it('reminds the recruiter and their Team Lead the day after, once, and nobody else', async () => {
      const t = await team();
      const { interviewId, candidateName } = await rescheduled(t);
      // Moved today: nothing yet.
      expect(await followUps(t.recCookie)).toEqual([]);
      // Make the move yesterday.
      await rewriteLog(prisma, (tx) =>
        tx.interviewChange.updateMany({
          where: { interviewId, rescheduleSide: { not: null } },
          data: { createdAt: new Date(Date.now() - 24 * 60 * MINUTE_MS) },
        }),
      );
      const forRec = await followUps(t.recCookie);
      const forTl = await followUps(t.tlCookie);
      for (const items of [forRec, forTl]) {
        expect(items).toHaveLength(1);
        expect(items[0]?.message).toContain('Client rescheduled');
        expect(items[0]?.message).toContain(candidateName);
        expect(items[0]?.message).toContain('Reason: Panel busy');
      }
      expect(await followUps(t.otherCookie)).toEqual([]);
      expect(await followUps(t.recCookie)).toHaveLength(1);
    });

    it('does not remind for an interview cancelled since, or moved more than three days ago', async () => {
      const t = await team();
      const cancelled = await rescheduled(t);
      const old = await rescheduled(t);
      await rewriteLog(prisma, (tx) =>
        tx.interviewChange.updateMany({
          where: {
            interviewId: { in: [cancelled.interviewId, old.interviewId] },
            rescheduleSide: { not: null },
          },
          data: { createdAt: new Date(Date.now() - 24 * 60 * MINUTE_MS) },
        }),
      );
      await rewriteLog(prisma, (tx) =>
        tx.interviewChange.updateMany({
          where: {
            interviewId: old.interviewId,
            rescheduleSide: { not: null },
          },
          data: { createdAt: new Date(Date.now() - 5 * 24 * 60 * MINUTE_MS) },
        }),
      );
      await send('patch', t.recCookie, `/interviews/${cancelled.interviewId}`, {
        status: 'CANCELLED',
        note: 'Outcome noted',
      }).expect(200);
      expect(await followUps(t.recCookie)).toEqual([]);
    });
  });

  describe('next-day reminder of an interview with no result (T-2332, FLOW-033)', () => {
    const pendings = async (cookie: string) => {
      await get(cookie, '/notifications/unread-count').expect(200);
      const res = await get(
        cookie,
        '/notifications?kind=INTERVIEW_PENDING_OUTCOME',
      ).expect(200);
      return res.body.items as Item[];
    };

    /** An interview booked ahead, then moved in the database to `daysAgo` days back (the API refuses a past time). */
    async function past(t: Awaited<ReturnType<typeof team>>, daysAgo: number) {
      const { submissionId, candidateName } = await submit(
        t.recCookie,
        t.requirement.id,
      );
      const interviewId = await schedule(t.recCookie, submissionId, 60);
      await prisma.interview.update({
        where: { id: interviewId },
        data: {
          scheduledAt: new Date(Date.now() - daysAgo * 24 * 60 * MINUTE_MS),
        },
      });
      return { interviewId, candidateName };
    }

    it('reminds the recruiter and their Team Lead once, and nobody else', async () => {
      const t = await team();
      const { candidateName, interviewId } = await past(t, 1);
      const forRec = await pendings(t.recCookie);
      const forTl = await pendings(t.tlCookie);
      for (const items of [forRec, forTl]) {
        expect(items).toHaveLength(1);
        expect(items[0]?.message).toContain('Result pending');
        expect(items[0]?.message).toContain(candidateName);
      }
      expect(await pendings(t.otherCookie)).toEqual([]);
      expect(await pendings(t.recCookie)).toHaveLength(1);
      const listed = await get(
        t.recCookie,
        '/interviews?result=PENDING',
      ).expect(200);
      expect(listed.body.items.map((i: { id: string }) => i.id)).toContain(
        interviewId,
      );
    });

    it('raises none when a result exists, the date is ahead, the interview is cancelled or it is over three days old', async () => {
      const t = await team();
      const withResult = await past(t, 1);
      const cancelled = await past(t, 1);
      const old = await past(t, 5);
      await send('patch', t.recCookie, `/interviews/${cancelled.interviewId}`, {
        status: 'CANCELLED',
        note: 'Outcome noted',
      }).expect(200);
      await send(
        'patch',
        t.recCookie,
        `/interviews/${withResult.interviewId}`,
        {
          result: 'HOLD',
          note: 'Waiting on budget',
        },
      ).expect(200);
      // Booked ahead and left there: not pending yet.
      const { submissionId } = await submit(t.recCookie, t.requirement.id);
      await schedule(t.recCookie, submissionId, 3 * 24 * 60);
      expect(await pendings(t.recCookie)).toEqual([]);
      expect(old.interviewId).toBeTruthy();
    });
  });
});
