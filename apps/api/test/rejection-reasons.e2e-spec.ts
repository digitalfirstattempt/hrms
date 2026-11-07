import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';

// T-882 (F-149): rejection reason catalog, the reason on a drop, vendor feedback and analytics.
describe('Rejection reasons (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const reasonIds: string[] = [];
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function addReason(cookie: string, label = `Deepa ${randomUUID()}`) {
    const res = await post(cookie, '/rejection-reasons', {
      label,
      vendorFeedback: 'The profile does not match the role right now.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    reasonIds.push(res.body.id);
    return res.body as { id: string; label: string; vendorFeedback: string };
  }

  /** Owner, Manager with a client and job, TL, Recruiter, a vendor with a login, and one vendor candidate in the pipeline. */
  async function world() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
    });
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: manager.id,
        createdById: manager.id,
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: manager.id,
          },
        },
      },
    });
    vendorIds.push(vendor.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId: manager.id,
        vendorId: vendor.id,
        vendorConsentAt: new Date(),
      },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: rec.id,
      },
    });
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const vendorCookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return {
      vendor,
      submission,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      vendorCookie,
    };
  }

  const vendorView = async (cookie: string) =>
    (
      await http()
        .get('/api/v1/vendor-portal/submissions')
        .set('Cookie', cookie)
        .expect(200)
    ).body.items[0] as { stage: string | null; rejection: unknown };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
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
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.rejectionReason.deleteMany({
      where: { id: { in: reasonIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('only the Owner writes the catalog; staff who move candidates read it; Accounts is refused', async () => {
    const w = await world();
    const accounts = await createDeepa('ACCOUNTS');
    const reason = await addReason(w.bossCookie);
    for (const cookie of [w.managerCookie, w.tlCookie, w.recCookie]) {
      const list = await get(cookie, '/rejection-reasons?pageSize=100').expect(
        200,
      );
      expect(list.body.items.map((r: { id: string }) => r.id)).toContain(
        reason.id,
      );
      expect(
        (
          await post(cookie, '/rejection-reasons', {
            label: 'x',
            vendorFeedback: 'y',
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (await get(await sessionFor(accounts), '/rejection-reasons')).status,
    ).toBe(403);
  });

  it('refuses a null field on update, and writes by non-Owners, Accounts analytics and vendor sessions', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    const patch = (cookie: string, body: object) =>
      http()
        .patch(`/api/v1/rejection-reasons/${reason.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);
    expect((await patch(w.bossCookie, { label: null })).status).toBe(400);
    expect((await patch(w.bossCookie, { vendorFeedback: null })).status).toBe(
      400,
    );
    for (const cookie of [w.managerCookie, w.tlCookie, w.recCookie]) {
      expect((await patch(cookie, { label: 'x' })).status).toBe(403);
      expect(
        (await post(cookie, `/rejection-reasons/${reason.id}/archive`)).status,
      ).toBe(403);
    }
    const accounts = await sessionFor(await createDeepa('ACCOUNTS'));
    expect((await get(accounts, '/rejection-reasons/analytics')).status).toBe(
      403,
    );
    expect((await get(w.vendorCookie, '/rejection-reasons')).status).toBe(401);
    expect(
      (await get(w.vendorCookie, '/rejection-reasons/analytics')).status,
    ).toBe(401);
  });

  it('validates the body and refuses a duplicate name', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    expect(
      (
        await post(w.bossCookie, '/rejection-reasons', {
          label: ' ',
          vendorFeedback: 'ok',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(w.bossCookie, '/rejection-reasons', {
          label: 'ok',
          vendorFeedback: '',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(w.bossCookie, '/rejection-reasons', {
          label: reason.label,
          vendorFeedback: 'ok',
        })
      ).status,
    ).toBe(409);
  });

  it('a drop with a reason keeps it, the vendor reads the feedback only, leaving Dropped clears it', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    expect((await vendorView(w.vendorCookie)).rejection).toBeNull();

    const moved = await post(
      w.managerCookie,
      `/submissions/${w.submission.id}/move`,
      {
        stage: 'DROPPED',
        rejectionReasonId: reason.id,
      },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.rejectionReason).toEqual({
      id: reason.id,
      label: reason.label,
    });

    const seen = await vendorView(w.vendorCookie);
    expect(seen.stage).toBe('DROPPED');
    expect(seen.rejection).toEqual({ vendorFeedback: reason.vendorFeedback });

    const back = await post(
      w.managerCookie,
      `/submissions/${w.submission.id}/move`,
      {
        stage: 'SCREENING',
      },
    );
    expect(back.body.rejectionReason).toBeNull();
    expect((await vendorView(w.vendorCookie)).rejection).toBeNull();
  });

  it('refuses a reason on any move but Dropped, and an unknown or archived one', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    const move = (body: object) =>
      post(w.managerCookie, `/submissions/${w.submission.id}/move`, body);
    expect(
      (await move({ stage: 'SCREENING', rejectionReasonId: reason.id })).status,
    ).toBe(400);
    expect(
      (await move({ stage: 'DROPPED', rejectionReasonId: randomUUID() }))
        .status,
    ).toBe(400);
    expect(
      (await move({ stage: 'DROPPED', rejectionReasonId: 'nope' })).status,
    ).toBe(400);
    await post(w.bossCookie, `/rejection-reasons/${reason.id}/archive`).expect(
      200,
    );
    expect(
      (await move({ stage: 'DROPPED', rejectionReasonId: reason.id })).status,
    ).toBe(400);
    expect((await move({ stage: 'DROPPED' })).status).toBe(200);
    const list = await get(
      w.bossCookie,
      '/rejection-reasons?pageSize=100',
    ).expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).not.toContain(
      reason.id,
    );
  });

  it('a Recruiter asks with a reason and the approval drops with it', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    const asked = await post(w.recCookie, '/stage-change-requests', {
      submissionId: w.submission.id,
      stage: 'DROPPED',
      rejectionReasonId: reason.id,
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.rejectionReason).toEqual({
      id: reason.id,
      label: reason.label,
    });
    const wrongStage = await post(w.recCookie, '/stage-change-requests', {
      submissionId: w.submission.id,
      stage: 'SELECTED',
      rejectionReasonId: reason.id,
    });
    expect(wrongStage.status).toBe(400);
    await post(
      w.tlCookie,
      `/stage-change-requests/${asked.body.id}/approve`,
    ).expect(200);
    const row = await prisma.submission.findUniqueOrThrow({
      where: { id: w.submission.id },
    });
    expect(row.stage).toBe('DROPPED');
    expect(row.rejectionReasonId).toBe(reason.id);
  });

  it('analytics count dropped candidates by reason inside the caller scope', async () => {
    const w = await world();
    const reason = await addReason(w.bossCookie);
    await post(w.managerCookie, `/submissions/${w.submission.id}/move`, {
      stage: 'DROPPED',
      rejectionReasonId: reason.id,
    }).expect(200);
    const mine = await get(
      w.managerCookie,
      `/rejection-reasons/analytics?vendorId=${w.vendor.id}`,
    ).expect(200);
    expect(mine.body).toEqual({
      items: [{ reasonId: reason.id, label: reason.label, count: 1 }],
      total: 1,
    });
    const other = await get(
      w.otherManagerCookie,
      `/rejection-reasons/analytics?vendorId=${w.vendor.id}`,
    ).expect(200);
    expect(other.body).toEqual({ items: [], total: 0 });
    const owner = await get(
      w.bossCookie,
      `/rejection-reasons/analytics?vendorId=${w.vendor.id}`,
    ).expect(200);
    expect(owner.body.total).toBe(1);
    expect(
      (await get(w.bossCookie, '/rejection-reasons/analytics?vendorId=bad'))
        .status,
    ).toBe(400);
  });
});
