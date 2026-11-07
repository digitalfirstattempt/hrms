import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { AGENCY_RESTRICTED, AGENCY_SUSPENDED } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { addDays } from './../src/subscriptions/subscription-rules.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const VENDOR_PASSWORD = 'a-vendor-password-1';

// T-1590 (D-835): a vendor portal session follows the state of the vendor's own agency, as staff do (D-750).
describe('Vendor portal while the agency is lapsed (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function world() {
    const agency = await prisma.agency.create({
      data: { name: `Deepa Agency ${randomUUID().slice(0, 8)}` },
    });
    agencyIds.push(agency.id);
    const owner = await createDeepa('BOSS', null, { agencyId: agency.id });
    const manager = await createDeepa('MANAGER', owner.id, {
      agencyId: agency.id,
    });
    const ownerCookie = await sessionFor(owner);
    await http()
      .get('/api/v1/subscription')
      .set('Cookie', ownerCookie)
      .expect(200);
    const managerCookie = await sessionFor(manager);
    const created = await http()
      .post('/api/v1/vendors')
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
      })
      .expect(201);
    const email = `vendor+${randomUUID()}@agency.test`;
    await http()
      .post(`/api/v1/vendors/${created.body.id as string}/login`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(201);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const header = login.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { agencyId: agency.id, cookie };
  }

  const setSub = (agencyId: string, days: number) =>
    prisma.agencySubscription.update({
      where: { agencyId },
      data: {
        status: 'EXPIRED',
        currentPeriodStart: addDays(new Date(), days - 60),
        currentPeriodEnd: addDays(new Date(), days),
        cancelAtPeriodEnd: false,
        graceUntil: null,
      },
    });

  const read = (cookie: string) =>
    http().get('/api/v1/vendor-portal/submissions').set('Cookie', cookie);
  const write = (cookie: string) =>
    http()
      .post('/api/v1/vendor-portal/seats')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({});
  const password = (cookie: string) =>
    http()
      .post('/api/v1/vendor-portal/auth/password')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({});

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: { agencyId: { in: agencyIds } },
      select: { id: true },
    });
    const vendorIds = vendors.map((v) => v.id);
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('a vendor of an agency in good standing or grace is not held back', async () => {
    const w = await world();
    await read(w.cookie).expect(200);
    await setSub(w.agencyId, -2);
    await read(w.cookie).expect(200);
  });

  it('read only: reads pass, writes are refused with AGENCY_RESTRICTED', async () => {
    const w = await world();
    await setSub(w.agencyId, -10);
    await read(w.cookie).expect(200);
    const res = await write(w.cookie).expect(403);
    expect(res.body.code).toBe(AGENCY_RESTRICTED);
  });

  it('suspended: every portal call is refused with AGENCY_SUSPENDED, own session routes stay open', async () => {
    const w = await world();
    await setSub(w.agencyId, -40);
    expect((await read(w.cookie).expect(403)).body.code).toBe(AGENCY_SUSPENDED);
    expect((await write(w.cookie).expect(403)).body.code).toBe(
      AGENCY_SUSPENDED,
    );
    // The password route passes the agency check (it fails on its own validation instead).
    const pw = await password(w.cookie);
    expect(pw.body.code).not.toBe(AGENCY_SUSPENDED);
    expect(pw.status).toBe(400);
  });

  it('a platform suspension refuses the vendor too, and a reactivation lets it back', async () => {
    const w = await world();
    await prisma.agency.update({
      where: { id: w.agencyId },
      data: { status: 'SUSPENDED' },
    });
    expect((await read(w.cookie).expect(403)).body.code).toBe(AGENCY_SUSPENDED);
    await prisma.agency.update({
      where: { id: w.agencyId },
      data: { status: 'ACTIVE' },
    });
    await read(w.cookie).expect(200);
  });
});
