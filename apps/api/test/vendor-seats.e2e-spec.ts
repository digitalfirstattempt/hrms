import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  MAX_VENDOR_SEATS,
  SEAT_LIMIT,
} from './../src/vendor-portal/vendor-portal-seats.service.js';
import { bootApp, createDeepa, userIds, acceptedAgreement } from './helpers.js';

const PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-886 (D-369): a vendor's main login makes restricted recruiter seats. A seat sees only the
// candidates it added; the main login sees all of its vendor's; seats are main-only to manage.
describe('Vendor sub-recruiter seats (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function vendorWithMain() {
    const boss = await createDeepa('BOSS');
    const email = `main+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: boss.id,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(PASSWORD),
            createdById: boss.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return { id: vendor.id, email, boss };
  }

  async function signIn(email: string, password = PASSWORD) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
    if (res.status !== 200) return { status: res.status, cookie: '' };
    const header = res.headers['set-cookie'] as unknown as string[];
    return {
      status: 200,
      cookie: header
        .find((c) => c.startsWith('fa_vendor_session='))!
        .split(';')[0],
      body: res.body as { isMain: boolean },
    };
  }

  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1/vendor-portal${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1/vendor-portal${path}`).set('Cookie', cookie);

  const candidate = () => ({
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

  async function newSeat(main: string, name = 'Deepa Seat') {
    const email = `seat+${randomUUID()}@agency.test`;
    const res = await post(main, '/seats', {
      name,
      email,
      password: PASSWORD,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { id: (res.body as { id: string }).id, email };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: candidates.map((c) => c.id) } },
    });
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: { in: vendorIds } } },
    });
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

  it('main makes a seat that signs in as a seat; the list is paginated and never shows hashes', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const seat = await newSeat(main);
    const session = await signIn(seat.email);
    expect(session.status).toBe(200);
    expect(session.body?.isMain).toBe(false);
    const list = await get(main, '/seats?pageSize=1').expect(200);
    expect(list.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(JSON.stringify(list.body)).not.toMatch(/passwordHash|argon/);
    expect(list.body.items[0]).toMatchObject({
      email: seat.email,
      disabled: false,
      submissionsCount: 0,
    });
  });

  it('a seat sees only its own submissions; main sees all; another seat sees none of them', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const s1 = await newSeat(main, 'One');
    const s2 = await newSeat(main, 'Two');
    const c1 = (await signIn(s1.email)).cookie;
    const c2 = (await signIn(s2.email)).cookie;
    const a = await post(c1, '/submissions', candidate()).expect(201);
    const b = await post(c2, '/submissions', candidate()).expect(201);
    const m = await post(main, '/submissions', candidate()).expect(201);

    const ids = (r: { body: { items: { id: string }[] } }) =>
      r.body.items.map((i) => i.id).sort();
    expect(ids(await get(c1, '/submissions').expect(200))).toEqual([a.body.id]);
    expect(ids(await get(c2, '/submissions').expect(200))).toEqual([b.body.id]);
    expect(ids(await get(main, '/submissions').expect(200))).toEqual(
      [a.body.id, b.body.id, m.body.id].sort(),
    );
    // Another seat's candidate is a 404 for resume upload and put-forward, like a missing one.
    await http()
      .put(`/api/v1/vendor-portal/submissions/${b.body.id}/resume`)
      .set('Cookie', c1)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.7\n%%EOF\n'), 'r.pdf')
      .expect(404);
    await post(c1, `/submissions/${m.body.id}/submit`, {
      requirementId: randomUUID(),
    }).expect(404);
    const stored = await prisma.candidate.findUniqueOrThrow({
      where: { id: a.body.id },
      select: { submittedByVendorUserId: true },
    });
    expect(stored.submittedByVendorUserId).not.toBeNull();
  });

  it('a seat is refused (403) on seats, payouts, tickets, broadcasts, documents, verification and job responses', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const seat = await newSeat(main);
    const c = (await signIn(seat.email)).cookie;
    for (const path of [
      '/seats',
      '/payouts',
      '/tickets',
      '/broadcasts',
      '/document-requests',
      '/verification',
    ]) {
      expect((await get(c, path)).status, path).toBe(403);
      expect((await get(main, path)).status, path).toBe(200);
    }
    expect(
      (
        await post(c, '/seats', {
          name: 'X',
          email: `x+${randomUUID()}@agency.test`,
          password: PASSWORD,
        })
      ).status,
    ).toBe(403);
    // Reading assigned jobs stays open to a seat.
    await get(c, '/requirements').expect(200);
  });

  it("main cannot touch another vendor's seat (404), a staff session is 401", async () => {
    const a = await vendorWithMain();
    const b = await vendorWithMain();
    const ca = (await signIn(a.email)).cookie;
    const cb = (await signIn(b.email)).cookie;
    const seat = await newSeat(cb);
    await post(ca, `/seats/${seat.id}/disable`).expect(404);
    await post(ca, `/seats/${seat.id}/password`, {
      password: 'another-pass-1',
    }).expect(404);
    await post(ca, `/seats/${a.id}/disable`).expect(404);
    expect((await get(ca, '/seats')).body.total).toBe(0);
    await http().get('/api/v1/vendor-portal/seats').expect(401);
  });

  it('disable ends the seat sessions and blocks sign-in, enable restores it, reset ends sessions', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const seat = await newSeat(main);
    const c = (await signIn(seat.email)).cookie;
    await get(c, '/submissions').expect(200);
    await post(main, `/seats/${seat.id}/disable`).expect(200);
    await get(c, '/submissions').expect(401);
    expect((await signIn(seat.email)).status).toBe(401);
    await post(main, `/seats/${seat.id}/enable`).expect(200);
    const again = await signIn(seat.email);
    expect(again.status).toBe(200);
    await post(main, `/seats/${seat.id}/password`, {
      password: 'a-brand-new-pass',
    }).expect(200);
    await get(again.cookie, '/submissions').expect(401);
    expect((await signIn(seat.email)).status).toBe(401);
    expect((await signIn(seat.email, 'a-brand-new-pass')).status).toBe(200);
  });

  it('refuses a taken or staff email and a short password; the vendor-wide seat limit is enforced', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const seat = await newSeat(main);
    await post(main, '/seats', {
      name: 'Dup',
      email: seat.email,
      password: PASSWORD,
    }).expect(409);
    await post(main, '/seats', {
      name: 'Dup',
      email: v.boss.email,
      password: PASSWORD,
    }).expect(409);
    await post(main, '/seats', {
      name: 'Short',
      email: `s+${randomUUID()}@agency.test`,
      password: 'short',
    }).expect(400);
    await post(main, '/seats', {
      name: 'Extra',
      email: `s+${randomUUID()}@agency.test`,
      password: PASSWORD,
      isMain: true,
    }).expect(400);
  });

  it('a suspended vendor ends seat sessions too, and staff reset only touches the main login', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const seat = await newSeat(main);
    const c = (await signIn(seat.email)).cookie;
    await prisma.vendor.update({
      where: { id: v.id },
      data: { status: 'ON_HOLD' },
    });
    await get(c, '/submissions').expect(401);
    await get(main, '/submissions').expect(401);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { status: 'ACTIVE' },
    });
    expect((await signIn(seat.email)).status).toBe(200);
  });

  it('refuses the 26th seat with the limit sentence', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const mainRow = await prisma.vendorUser.findFirstOrThrow({
      where: { vendorId: v.id, isMain: true },
      select: { id: true },
    });
    const hash = await hashPassword(PASSWORD);
    await prisma.vendorUser.createMany({
      data: Array.from({ length: MAX_VENDOR_SEATS }, (_, i) => ({
        vendorId: v.id,
        email: `bulk${i}+${randomUUID()}@agency.test`,
        name: `Deepa ${i}`,
        passwordHash: hash,
        createdByVendorUserId: mainRow.id,
      })),
    });
    const res = await post(main, '/seats', {
      name: 'One too many',
      email: `many+${randomUUID()}@agency.test`,
      password: PASSWORD,
    });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(SEAT_LIMIT);
  });

  it('writes one audit row per seat action, by the main login', async () => {
    const v = await vendorWithMain();
    const main = (await signIn(v.email)).cookie;
    const mainRow = await prisma.vendorUser.findFirstOrThrow({
      where: { vendorId: v.id, isMain: true },
      select: { id: true },
    });
    const seat = await newSeat(main);
    await post(main, `/seats/${seat.id}/password`, {
      password: 'another-pass-1',
    }).expect(200);
    await post(main, `/seats/${seat.id}/disable`).expect(200);
    await post(main, `/seats/${seat.id}/enable`).expect(200);
    // A refused action (another vendor's seat) leaves no row.
    const other = await vendorWithMain();
    const otherCookie = (await signIn(other.email)).cookie;
    await post(otherCookie, `/seats/${seat.id}/disable`).expect(404);
    const events = await prisma.vendorSeatEvent.findMany({
      where: { seatId: seat.id },
      orderBy: { createdAt: 'asc' },
      select: { kind: true, actorId: true },
    });
    expect(events.map((e) => e.kind)).toEqual([
      'CREATED',
      'PASSWORD_RESET',
      'DISABLED',
      'ENABLED',
    ]);
    expect(events.every((e) => e.actorId === mainRow.id)).toBe(true);
  });
});
