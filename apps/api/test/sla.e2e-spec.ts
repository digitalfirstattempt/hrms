import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, indiaDayStart } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const HOUR_MS = 60 * 60 * 1000;
const SHORTLIST_KEY = 'sla.shortlistHours';

type Row = {
  clock: string;
  submissionId: string;
  interviewId: string | null;
  interviewAt: string | null;
  timeSet: boolean;
  startedAt: string;
  state: string;
  overdueHours: number;
  elapsedHours: number;
};
type Listed = {
  items: Row[];
  total: number;
  counts: {
    clock: string;
    running: number;
    breached: number;
    targetHours: number;
  }[];
};

// T-889 (D-198 to D-200, F-156): SLA clocks for interview feedback, shortlist and joining, and their notices.
describe('Recruitment SLA (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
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
    return { boss, manager, tl, recruiter, requirementId: requirement.id };
  }
  type Org = Awaited<ReturnType<typeof org>>;

  /** A submission of the recruiter in `stage`, whose newest stage change is `hours` old. */
  async function submission(
    o: Org,
    stage: 'CV_SUBMITTED' | 'SELECTED',
    hours: number,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: o.recruiter.id,
      },
      select: { id: true },
    });
    const row = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: o.requirementId,
        ownerId: o.recruiter.id,
        stage,
        updatedAt: ago(hours),
        stageChanges: {
          create: {
            toStage: stage,
            changedById: o.manager.id,
            createdAt: ago(hours),
          },
        },
      },
      select: { id: true },
    });
    return row.id;
  }

  async function interview(
    submissionId: string,
    o: Org,
    hoursAgo: number,
    status: 'SCHEDULED' | 'COMPLETED' = 'SCHEDULED',
  ) {
    const row = await prisma.interview.create({
      data: {
        submissionId,
        scheduledAt: ago(hoursAgo),
        status,
        createdById: o.manager.id,
      },
      select: { id: true },
    });
    return row.id;
  }

  const list = async (user: TestUser, query: string) => {
    const res = await get(user, `/sla?${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Listed;
  };
  const notices = async (user: TestUser) => {
    expect((await get(user, '/notifications/unread-count')).status).toBe(200);
    const res = await get(user, '/notifications?kind=SLA_BREACHED');
    expect(res.status).toBe(200);
    return res.body.items as { message: string; slaClock: string | null }[];
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany({ where: { key: SHORTLIST_KEY } });
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: SHORTLIST_KEY, changedById: { in: userIds } },
    });
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.interviewChange.deleteMany({
      where: { interview: { submission: mine } },
    });
    await prisma.interview.deleteMany({ where: { submission: mine } });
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
      await prisma.user.deleteMany({ where: { id: { in: userIds }, role } });
    }
    await app.close();
  });

  it('lists running shortlist clocks, most overdue first, with the breached ones filterable', async () => {
    const o = await org();
    const late = await submission(o, 'CV_SUBMITTED', 100);
    const later = await submission(o, 'CV_SUBMITTED', 200);
    const fresh = await submission(o, 'CV_SUBMITTED', 10);

    const all = await list(o.recruiter, 'clock=SHORTLIST');
    expect(all.total).toBe(3);
    expect(all.items.map((r) => r.submissionId)).toEqual([later, late, fresh]);
    expect(all.items.map((r) => r.state)).toEqual([
      'BREACHED',
      'BREACHED',
      'ON_TRACK',
    ]);
    expect(all.items[0].overdueHours).toBe(200 - 72);
    expect(all.items[2].overdueHours).toBe(0);
    expect(all.counts.find((c) => c.clock === 'SHORTLIST')).toEqual({
      clock: 'SHORTLIST',
      running: 3,
      breached: 2,
      targetHours: 72,
    });

    const breached = await list(o.recruiter, 'clock=SHORTLIST&state=BREACHED');
    expect(breached.total).toBe(2);
    const onTrack = await list(o.recruiter, 'clock=SHORTLIST&state=ON_TRACK');
    expect(onTrack.items.map((r) => r.submissionId)).toEqual([fresh]);

    const page2 = await get(
      o.recruiter,
      '/sla?clock=SHORTLIST&pageSize=1&page=2',
    );
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.total).toBe(3);
  });

  it('a submission that moved on stops running, and a re-entry restarts the clock', async () => {
    const o = await org();
    const id = await submission(o, 'CV_SUBMITTED', 100);
    expect(
      (await list(o.recruiter, 'clock=SHORTLIST&state=BREACHED')).total,
    ).toBe(1);
    await prisma.submissionStageChange.create({
      data: {
        submissionId: id,
        fromStage: 'CV_SUBMITTED',
        toStage: 'SCREENING',
        changedById: o.manager.id,
        createdAt: ago(50),
      },
    });
    await prisma.submissionStageChange.create({
      data: {
        submissionId: id,
        fromStage: 'SCREENING',
        toStage: 'CV_SUBMITTED',
        changedById: o.manager.id,
        createdAt: ago(1),
      },
    });
    const after = await list(o.recruiter, 'clock=SHORTLIST');
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({
      state: 'ON_TRACK',
      elapsedHours: 1,
    });
    await prisma.submission.update({
      where: { id },
      data: { stage: 'SCREENING' },
    });
    expect((await list(o.recruiter, 'clock=SHORTLIST')).total).toBe(0);
  });

  it('feedback runs on scheduled interviews that have started; joining on Selected', async () => {
    const o = await org();
    const s = await submission(o, 'CV_SUBMITTED', 5);
    const breached = await interview(s, o, 30);
    await interview(s, o, 2);
    await interview(s, o, -5);
    await interview(s, o, 90, 'COMPLETED');
    const feedback = await list(o.recruiter, 'clock=FEEDBACK');
    expect(feedback.total).toBe(2);
    expect(feedback.items[0]).toMatchObject({
      interviewId: breached,
      state: 'BREACHED',
      overdueHours: 6,
    });
    expect(feedback.items[1].state).toBe('ON_TRACK');

    const j1 = await submission(o, 'SELECTED', 24 * 31);
    await submission(o, 'SELECTED', 24 * 5);
    const joining = await list(o.recruiter, 'clock=JOINING');
    expect(joining.items.map((r) => r.state)).toEqual(['BREACHED', 'ON_TRACK']);
    expect(joining.items[0].submissionId).toBe(j1);
    expect(joining.counts.find((c) => c.clock === 'JOINING')?.targetHours).toBe(
      720,
    );
  });

  it('carries the interview time and whether it was set, so a day-only round prints no midnight (T-2241)', async () => {
    const o = await org();
    const s = await submission(o, 'CV_SUBMITTED', 5);
    const day = addDays(indiaDay(new Date()), -3);
    const dayOnly = await prisma.interview.create({
      data: {
        submissionId: s,
        scheduledAt: indiaDayStart(day),
        timeSet: false,
        status: 'SCHEDULED',
        createdById: o.manager.id,
      },
      select: { id: true },
    });
    const timed = await interview(s, o, 2);
    const feedback = await list(o.recruiter, 'clock=FEEDBACK');
    const byId = new Map(feedback.items.map((r) => [r.interviewId, r]));
    expect(byId.get(dayOnly.id)).toMatchObject({
      interviewAt: indiaDayStart(day).toISOString(),
      timeSet: false,
      // The clock starts when the day is over (D-22157a), never shown as a time.
      startedAt: indiaDayStart(addDays(day, 1)).toISOString(),
    });
    expect(byId.get(timed)).toMatchObject({ timeSet: true });
    expect(byId.get(timed)?.interviewAt).toBe(byId.get(timed)?.startedAt);
    const shortlist = await list(o.recruiter, 'clock=SHORTLIST');
    expect(shortlist.items[0]).toMatchObject({
      interviewAt: null,
      timeSet: true,
    });
  });

  it('follows data scope per role and refuses Accounts and bad queries', async () => {
    const o = await org();
    const other = await org();
    await submission(o, 'CV_SUBMITTED', 100);
    for (const user of [o.recruiter, o.tl, o.manager, o.boss]) {
      expect(
        (await list(user, 'clock=SHORTLIST&state=BREACHED')).total,
      ).toBeGreaterThanOrEqual(1);
    }
    expect((await list(other.recruiter, 'clock=SHORTLIST')).total).toBe(0);
    expect((await list(other.tl, 'clock=SHORTLIST')).total).toBe(0);
    expect((await list(other.manager, 'clock=SHORTLIST')).total).toBe(0);
    expect((await list(o.manager, 'clock=SHORTLIST')).total).toBe(1);

    const accounts = await createDeepa('ACCOUNTS', o.boss.id);
    expect((await get(accounts, '/sla?clock=SHORTLIST')).status).toBe(403);
    expect((await get(o.recruiter, '/sla')).status).toBe(400);
    expect((await get(o.recruiter, '/sla?clock=NOPE')).status).toBe(400);
    expect(
      (await get(o.recruiter, '/sla?clock=JOINING&state=LATE')).status,
    ).toBe(400);
  });

  it('the Owner changes a target and the clocks follow it', async () => {
    const o = await org();
    await submission(o, 'CV_SUBMITTED', 100);
    expect(
      (await list(o.recruiter, 'clock=SHORTLIST&state=BREACHED')).total,
    ).toBe(1);
    const put = await http()
      .put(`/api/v1/settings/app/${SHORTLIST_KEY}`)
      .set('Cookie', await sessionFor(o.boss))
      .set('X-Requested-With', 'fetch')
      .send({ value: 500 });
    expect(put.status).toBe(200);
    const after = await list(o.recruiter, 'clock=SHORTLIST');
    expect(after.items[0].state).toBe('ON_TRACK');
    expect(after.counts.find((c) => c.clock === 'SHORTLIST')?.targetHours).toBe(
      500,
    );
    await prisma.appSetting.deleteMany({ where: { key: SHORTLIST_KEY } });
  });

  it('a breach tells the recruiter and Team Lead once; the Manager and Owner hear only at twice the target', async () => {
    const o = await org();
    await submission(o, 'CV_SUBMITTED', 100); // past 72h, not past 144h
    const escalated = await submission(o, 'CV_SUBMITTED', 200);

    const forRecruiter = await notices(o.recruiter);
    expect(forRecruiter).toHaveLength(2);
    expect(
      forRecruiter.some((n) => n.message.startsWith('Shortlist SLA breached')),
    ).toBe(true);
    expect((await notices(o.tl)).length).toBe(2);
    // A second check is quiet.
    expect((await notices(o.recruiter)).length).toBe(2);

    const forManager = await notices(o.manager);
    expect(forManager).toHaveLength(1);
    expect(
      forManager[0].message.startsWith('Escalated: Shortlist SLA breached'),
    ).toBe(true);
    expect((await notices(o.boss)).length).toBeGreaterThanOrEqual(1);
    const rows = await prisma.notification.findMany({
      where: { userId: o.manager.id, kind: 'SLA_BREACHED' },
      select: { slaKey: true },
    });
    expect(rows[0].slaKey).toContain(escalated);

    const other = await org();
    expect(await notices(other.recruiter)).toHaveLength(0);
  });

  it('a feedback breach notifies, and a stored former mute hides nothing (T-2335)', async () => {
    const o = await org();
    const s = await submission(o, 'CV_SUBMITTED', 5);
    await interview(s, o, 30);
    await prisma.user.update({
      where: { id: o.tl.id },
      data: { mutedNotificationKinds: ['SLA_BREACHED'] },
    });
    const forRecruiter = await notices(o.recruiter);
    expect(forRecruiter).toHaveLength(1);
    expect(forRecruiter[0].message).toContain(
      'Interview feedback SLA breached, 6h over',
    );
    expect(forRecruiter[0].message).toContain('round 1');
    expect(forRecruiter[0].slaClock).toBe('FEEDBACK');
    expect(await notices(o.tl)).toHaveLength(1);
  });
});
