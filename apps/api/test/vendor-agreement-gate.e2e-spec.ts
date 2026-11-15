import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_AGREEMENT_REQUIRED } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1717 (D-1710, Excel Vendor Agreement steps 4 and 9): a vendor with no acceptance, or an old version, is blocked
// from adding candidates until the version in force is accepted.
describe('Vendor agreement gate (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let otherManagerCookie: string;
  let tlCookie: string;
  const vendorIds: string[] = [];
  const publishedVersions: string[] = [];

  const http = () => request(app.getHttpServer());

  async function createVendor() {
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Gate ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: boss.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: vendor.id, cookie };
  }

  const candidateBody = () => ({
    name: 'Deepa',
    phone: randomPhone(),
    email: `deepa+${randomUUID()}@candidate.test`,
    currentLocation: 'Pune',
    experienceMonths: 30,
    currentCtcPaise: 24_000_000,
    expectedCtcPaise: 30_000_000,
    noticePeriodDays: 15,
    consent: true,
  });

  const addCandidate = (cookie: string) =>
    http()
      .post('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(candidateBody());

  // The vendor accepts in the portal itself (T-1718, D-1718); `cookie` is a vendor session.
  const accept = (cookie: string, version: number) =>
    http()
      .post('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ version });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    bossCookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
    otherManagerCookie = await sessionFor(other);
    tlCookie = await sessionFor(tl);
  });

  afterAll(async () => {
    for (const id of publishedVersions) {
      await prisma.vendorAgreementTerm.deleteMany({ where: { id } });
    }
    await prisma.candidate.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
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

  it('blocks a vendor with no acceptance, says so in the portal, then lets it through once accepted', async () => {
    const { id, cookie } = await createVendor();
    const blocked = await addCandidate(cookie);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(VENDOR_AGREEMENT_REQUIRED);

    const portal = await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .expect(200);
    expect(portal.body).toMatchObject({
      required: true,
      accepted: false,
      acceptedVersion: null,
    });
    expect(typeof portal.body.body).toBe('string');
    expect('effectiveFrom' in portal.body).toBe(true);

    const current = portal.body.currentVersion as number;
    const ok = await accept(cookie, current).expect(201);
    expect(ok.body).toMatchObject({ accepted: true, acceptedVersion: current });

    const after = await addCandidate(cookie);
    expect(after.status, JSON.stringify(after.body)).toBe(201);
    const again = await accept(cookie, current).expect(201);
    expect(again.body.accepted).toBe(true);
    expect(
      await prisma.vendorAgreementAcceptance.count({
        where: { vendorId: id },
      }),
    ).toBe(1);
  });

  it('blocks an accepted vendor again when a new version is published, until it accepts that one', async () => {
    const { id, cookie } = await createVendor();
    const first = await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .expect(200);
    const v = first.body.currentVersion as number;
    await accept(cookie, v).expect(201);
    expect((await addCandidate(cookie)).status).toBe(201);

    const published = await prisma.vendorAgreementTerm.create({
      data: { version: v + 1, body: 'Deepa new terms', createdById: boss.id },
      select: { id: true },
    });
    publishedVersions.push(published.id);

    const blocked = await addCandidate(cookie);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(VENDOR_AGREEMENT_REQUIRED);
    const portal = await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .expect(200);
    expect(portal.body).toMatchObject({
      required: true,
      currentVersion: v + 1,
      acceptedVersion: v,
      body: 'Deepa new terms',
    });

    // The old version is no longer acceptable.
    await accept(cookie, v).expect(409);
    await accept(cookie, v + 1).expect(201);
    expect((await addCandidate(cookie)).status).toBe(201);
    // The earlier acceptance stays in the record.
    expect(
      await prisma.vendorAgreementAcceptance.count({ where: { vendorId: id } }),
    ).toBe(2);
  });

  it('records which vendor login accepted and when, and no staff route can accept for a vendor', async () => {
    const { id, cookie } = await createVendor();
    const current = (
      await http().get('/api/v1/vendor-portal/agreement').set('Cookie', cookie)
    ).body.currentVersion as number;
    await accept(cookie, current).expect(201);
    const row = await prisma.vendorAgreementAcceptance.findFirstOrThrow({
      where: { vendorId: id },
    });
    const login = await prisma.vendorUser.findFirstOrThrow({
      where: { vendorId: id },
    });
    expect(row.acceptedByVendorUserId).toBe(login.id);
    expect(row.acceptedById).toBeNull();
    expect(row.acceptanceMethod).toBe('VENDOR_PORTAL');
    expect(row.bodySnapshot.length).toBeGreaterThan(0);
    expect(row.acceptedByName).toContain(login.email);
    expect(row.acceptedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    for (const staff of [bossCookie, managerCookie]) {
      await http()
        .post(`/api/v1/vendors/${id}/agreement-acceptance`)
        .set('Cookie', staff)
        .set('X-Requested-With', 'fetch')
        .send({ version: current })
        .expect(404);
    }
    // A staff session cannot use the portal route either.
    await http()
      .post('/api/v1/vendor-portal/agreement')
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ version: current })
      .expect(401);
  });

  it('refuses a version that is not in force and a body without one; a staff session on the portal read is 401', async () => {
    const { id, cookie } = await createVendor();
    await accept(cookie, 9999).expect(409);
    await http()
      .post('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({})
      .expect(400);
    await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', bossCookie)
      .expect(401);
    await http()
      .get(`/api/v1/vendors/${id}/agreement-status`)
      .set('Cookie', cookie)
      .expect(401);
    const status = await http()
      .get(`/api/v1/vendors/${id}/agreement-status`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(status.body).toMatchObject({ accepted: false });
    await http()
      .get(`/api/v1/vendors/${id}/agreement-status`)
      .set('Cookie', otherManagerCookie)
      .expect(404);
  });

  it('refuses a recruiter seat (not the main login) on the accept route, and records nothing', async () => {
    const { id, cookie } = await createVendor();
    const current = (
      await http().get('/api/v1/vendor-portal/agreement').set('Cookie', cookie)
    ).body.currentVersion as number;
    const email = `seat+${randomUUID()}@agency.test`;
    const main = await prisma.vendorUser.findFirstOrThrow({
      where: { vendorId: id, isMain: true },
    });
    await prisma.vendorUser.create({
      data: {
        vendorId: id,
        email,
        isMain: false,
        name: 'Deepa Seat',
        passwordHash: await hashPassword(VENDOR_PASSWORD),
        createdByVendorUserId: main.id,
      },
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const seatCookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    await accept(seatCookie, current).expect(403);
    expect(
      await prisma.vendorAgreementAcceptance.count({ where: { vendorId: id } }),
    ).toBe(0);
    // The read is main-login only too; the main login can still accept.
    await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', seatCookie)
      .expect(403);
    await accept(cookie, current).expect(201);
  });

  it('blocks put-forward over HTTP on a new version, and the staff vendor view moves Re-acceptance pending to Active (T-1717, T-1742)', async () => {
    const { id, cookie } = await createVendor();
    const staffState = async () =>
      (
        await http()
          .get(`/api/v1/vendors/${id}`)
          .set('Cookie', managerCookie)
          .expect(200)
      ).body.agreementState as string;
    const v = (
      await http().get('/api/v1/vendor-portal/agreement').set('Cookie', cookie)
    ).body.currentVersion as number;
    expect(await staffState()).toBe('ACCEPTANCE_PENDING');
    await accept(cookie, v).expect(201);
    expect(await staffState()).toBe('ACTIVE');
    const added = await addCandidate(cookie);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const candidateId = added.body.id as string;

    const published = await prisma.vendorAgreementTerm.create({
      data: { version: v + 1, body: 'Deepa newer terms', createdById: boss.id },
      select: { id: true },
    });
    publishedVersions.push(published.id);
    expect(await staffState()).toBe('REACCEPTANCE_PENDING');
    const list = await http()
      .get('/api/v1/vendors')
      .query({ pageSize: 100 })
      .set('Cookie', bossCookie)
      .expect(200);
    expect(
      list.body.items.find((x: { id: string }) => x.id === id)?.agreementState,
    ).toBe('REACCEPTANCE_PENDING');
    const portal = await http()
      .get('/api/v1/vendor-portal/agreement')
      .set('Cookie', cookie)
      .expect(200);
    expect(portal.body.state).toBe('REACCEPTANCE_PENDING');

    const put = (requirementId: string) =>
      http()
        .post(`/api/v1/vendor-portal/submissions/${candidateId}/submit`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ requirementId });
    const blocked = await put(randomUUID());
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(VENDOR_AGREEMENT_REQUIRED);

    await accept(cookie, v + 1).expect(201);
    expect(await staffState()).toBe('ACTIVE');
    // Past the agreement gate: the unknown job is now the refusal, not the agreement.
    const past = await put(randomUUID());
    expect(past.status).toBe(400);
  });
});
