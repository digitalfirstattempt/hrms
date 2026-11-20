import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { addDays, indiaDay, indiaDayStart } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const HOUR_MS = 60 * 60 * 1000;
const VENDOR_PASSWORD = 'vendor-correct-horse';
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS);
const phone = () => `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-1906 (D-1931): a vendor reads the turnaround of its own submissions only; staff-only figures stay hidden.
describe('Vendor SLA view (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let requirementId: string;
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function vendor() {
    const email = `vendor+${randomUUID()}@agency.test`;
    const v = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
        ownerId: manager.id,
        createdById: manager.id,
        agreementAcceptances: await acceptedAgreement(prisma, manager.id),
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: manager.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(v.id);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: v.id, cookie };
  }

  /** A candidate of `vendorId` (null = staff's own) in `stage`, whose newest stage change is `hours` old. */
  async function submission(
    vendorId: string | null,
    stage: 'CV_SUBMITTED' | 'SELECTED',
    hours: number,
    name = 'Deepa Candidate',
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name,
        phone: phone(),
        ownerId: recruiter.id,
        vendorId,
        vendorConsentAt: vendorId ? new Date() : null,
      },
      select: { id: true },
    });
    const row = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: recruiter.id,
        stage,
        updatedAt: ago(hours),
        stageChanges: {
          create: {
            toStage: stage,
            changedById: manager.id,
            createdAt: ago(hours),
          },
        },
      },
      select: { id: true },
    });
    return { candidateId: candidate.id, submissionId: row.id };
  }

  const vget = (cookie: string, query: string) =>
    http().get(`/api/v1/vendor-portal/sla?${query}`).set('Cookie', cookie);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const req = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Secret Role ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementId = req.id;
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { ownerId: { in: userIds } },
      select: { id: true },
    });
    const cids = candidates.map((c) => c.id);
    const subs = { candidateId: { in: cids } };
    await prisma.interview.deleteMany({ where: { submission: subs } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: subs },
    });
    await prisma.submission.deleteMany({ where: subs });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: cids } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it("shows only the vendor's own shortlist, joining and feedback turnaround, with nothing staff-only", async () => {
    const mine = await vendor();
    const other = await vendor();
    const late = await submission(mine.id, 'CV_SUBMITTED', 100, 'Deepa Late');
    await submission(mine.id, 'CV_SUBMITTED', 10, 'Deepa Fresh');
    await submission(mine.id, 'SELECTED', 50, 'Deepa Selected');
    await submission(other.id, 'CV_SUBMITTED', 200, 'Other Vendor Candidate');
    await submission(null, 'CV_SUBMITTED', 300, 'Staff Candidate');
    await prisma.interview.create({
      data: {
        submissionId: late.submissionId,
        scheduledAt: ago(30),
        status: 'SCHEDULED',
        createdById: manager.id,
      },
    });

    const shortlist = await vget(mine.cookie, 'clock=SHORTLIST').expect(200);
    expect(shortlist.body.total).toBe(2);
    expect(
      shortlist.body.items.map(
        (r: { candidate: { name: string } }) => r.candidate.name,
      ),
    ).toEqual(['Deepa Late', 'Deepa Fresh']);
    expect(shortlist.body.items.map((r: { state: string }) => r.state)).toEqual(
      ['BREACHED', 'ON_TRACK'],
    );
    expect(shortlist.body.counts).toEqual([
      { clock: 'FEEDBACK', running: 1, pastTarget: 1, targetHours: 24 },
      { clock: 'SHORTLIST', running: 2, pastTarget: 1, targetHours: 72 },
      { clock: 'JOINING', running: 1, pastTarget: 0, targetHours: 720 },
    ]);
    // Staff-only figures and identities are not in the payload at all.
    expect(Object.keys(shortlist.body.items[0]).sort()).toEqual([
      'candidate',
      'clock',
      'elapsedHours',
      'interviewAt',
      'startedAt',
      'state',
      'timeSet',
    ]);
    expect(Object.keys(shortlist.body.counts[0]).sort()).toEqual([
      'clock',
      'pastTarget',
      'running',
      'targetHours',
    ]);
    const text = JSON.stringify(shortlist.body);
    for (const hidden of [
      recruiter.id,
      manager.id,
      requirementId,
      'Secret Role',
      'Deepa Textiles',
      'overdueHours',
      'Other Vendor Candidate',
      'Staff Candidate',
    ]) {
      expect(text).not.toContain(hidden);
    }

    expect(shortlist.body.items[0]).toMatchObject({
      interviewAt: null,
      timeSet: true,
    });

    const joining = await vget(mine.cookie, 'clock=JOINING').expect(200);
    expect(
      joining.body.items.map(
        (r: { candidate: { name: string } }) => r.candidate.name,
      ),
    ).toEqual(['Deepa Selected']);

    const feedback = await vget(mine.cookie, 'clock=FEEDBACK').expect(200);
    expect(feedback.body.total).toBe(1);
    expect(feedback.body.items[0].candidate.name).toBe('Deepa Late');
    expect(JSON.stringify(feedback.body)).not.toContain('interviewId');

    const breached = await vget(
      mine.cookie,
      'clock=SHORTLIST&state=BREACHED',
    ).expect(200);
    expect(breached.body.total).toBe(1);

    // The other vendor sees its own only.
    const theirs = await vget(other.cookie, 'clock=SHORTLIST').expect(200);
    expect(
      theirs.body.items.map(
        (r: { candidate: { name: string } }) => r.candidate.name,
      ),
    ).toEqual(['Other Vendor Candidate']);
  });

  it('says a day-only interview has no time: its day, not the end of the day the clock starts at (T-2241)', async () => {
    const mine = await vendor();
    const dayOnly = await submission(mine.id, 'CV_SUBMITTED', 5, 'Deepa Day');
    const timed = await submission(mine.id, 'CV_SUBMITTED', 5, 'Deepa Timed');
    const day = addDays(indiaDay(new Date()), -3);
    await prisma.interview.create({
      data: {
        submissionId: dayOnly.submissionId,
        scheduledAt: indiaDayStart(day),
        timeSet: false,
        status: 'SCHEDULED',
        createdById: manager.id,
      },
    });
    await prisma.interview.create({
      data: {
        submissionId: timed.submissionId,
        scheduledAt: ago(30),
        status: 'SCHEDULED',
        createdById: manager.id,
      },
    });
    const feedback = await vget(mine.cookie, 'clock=FEEDBACK').expect(200);
    const byName = new Map(
      feedback.body.items.map((r: { candidate: { name: string } }) => [
        r.candidate.name,
        r,
      ]),
    );
    expect(byName.get('Deepa Day')).toMatchObject({
      interviewAt: indiaDayStart(day).toISOString(),
      timeSet: false,
      startedAt: indiaDayStart(addDays(day, 1)).toISOString(),
    });
    expect(byName.get('Deepa Timed')).toMatchObject({ timeSet: true });
  });

  it('is closed to staff sessions and to no session, validates the clock and pages', async () => {
    const v = await vendor();
    const bossCookie = await sessionFor(boss);
    await http()
      .get('/api/v1/vendor-portal/sla?clock=SHORTLIST')
      .set('Cookie', bossCookie)
      .expect(401);
    await http().get('/api/v1/vendor-portal/sla?clock=SHORTLIST').expect(401);
    await vget(v.cookie, 'clock=NOPE').expect(400);
    await vget(v.cookie, '').expect(400);
    const empty = await vget(v.cookie, 'clock=SHORTLIST&pageSize=5').expect(
      200,
    );
    expect(empty.body).toMatchObject({
      items: [],
      total: 0,
      page: 1,
      pageSize: 5,
    });
    // The staff tracker rejects a vendor session.
    await http()
      .get('/api/v1/sla?clock=SHORTLIST')
      .set('Cookie', v.cookie)
      .expect(401);
  });
});
