import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
} from './helpers.js';

const PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-960 (D-408): a signed-in vendor reads its own specialties, preferred cities and sourcing
// capacity and nothing else; no other vendor's; a recruiter seat is refused; it cannot write.
describe('Vendor portal profile (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function vendorWithMain(
    sourcing: {
      specialties?: ('BFSI' | 'BPO' | 'IT' | 'SALES')[];
      preferredCities?: string[];
      sourcingCapacity?: number | null;
    } = {},
  ) {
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
        payoutTerms: 'Secret payout terms 11%',
        ...sourcing,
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

  async function signIn(email: string) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const get = (cookie: string, path = '/profile') =>
    http().get(`/api/v1/vendor-portal${path}`).set('Cookie', cookie);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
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

  it('shows the signed-in vendor its own three fields and no other vendor’s, with nothing else', async () => {
    const a = await vendorWithMain({
      specialties: ['BFSI', 'IT'],
      preferredCities: ['Pune', 'Mumbai'],
      sourcingCapacity: 40,
    });
    const b = await vendorWithMain({
      specialties: ['BPO'],
      preferredCities: ['Chennai'],
      sourcingCapacity: 15,
    });
    const mineA = await get(await signIn(a.email)).expect(200);
    expect(mineA.body).toEqual({
      specialties: ['BFSI', 'IT'],
      preferredCities: ['Pune', 'Mumbai'],
      sourcingCapacity: 40,
    });
    const mineB = await get(await signIn(b.email)).expect(200);
    expect(mineB.body).toEqual({
      specialties: ['BPO'],
      preferredCities: ['Chennai'],
      sourcingCapacity: 15,
    });
    expect(JSON.stringify([mineA.body, mineB.body])).not.toMatch(
      /Secret|payout|notes|ownerId|Deepa Staffing/,
    );
  });

  it('shows empty lists and a null capacity for a vendor with nothing stated', async () => {
    const v = await vendorWithMain();
    const res = await get(await signIn(v.email)).expect(200);
    expect(res.body).toEqual({
      specialties: [],
      preferredCities: [],
      sourcingCapacity: null,
    });
  });

  it('reads the vendor from the session: an id in the path or query changes nothing', async () => {
    const a = await vendorWithMain({ preferredCities: ['Pune'] });
    const b = await vendorWithMain({ preferredCities: ['Chennai'] });
    const cookie = await signIn(a.email);
    expect(
      (await get(cookie, `/profile?vendorId=${b.id}`).expect(200)).body
        .preferredCities,
    ).toEqual(['Pune']);
    await get(cookie, `/profile/${b.id}`).expect(404);
  });

  it('follows what staff record, and the portal cannot change it (read only)', async () => {
    const v = await vendorWithMain({ sourcingCapacity: 10 });
    const cookie = await signIn(v.email);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { sourcingCapacity: 25, specialties: ['SALES'] },
    });
    const res = await get(cookie).expect(200);
    expect(res.body).toMatchObject({
      sourcingCapacity: 25,
      specialties: ['SALES'],
    });
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      await http()
        [method]('/api/v1/vendor-portal/profile')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ sourcingCapacity: 999 })
        .expect(404);
    }
    const stored = await prisma.vendor.findUniqueOrThrow({
      where: { id: v.id },
      select: { sourcingCapacity: true },
    });
    expect(stored.sourcingCapacity).toBe(25);
  });

  it('refuses a recruiter seat (403) while the main login passes (D-408)', async () => {
    const v = await vendorWithMain({ preferredCities: ['Pune'] });
    const main = await signIn(v.email);
    const seatEmail = `seat+${randomUUID()}@agency.test`;
    await http()
      .post('/api/v1/vendor-portal/seats')
      .set('Cookie', main)
      .set('X-Requested-With', 'fetch')
      .send({ name: 'Deepa Seat', email: seatEmail, password: PASSWORD })
      .expect(201);
    const seat = await signIn(seatEmail);
    const refused = await get(seat).expect(403);
    expect(JSON.stringify(refused.body)).not.toContain('Pune');
    await get(main).expect(200);
  });

  it('needs a vendor session: none is 401, a staff session is 401', async () => {
    await http().get('/api/v1/vendor-portal/profile').expect(401);
    const boss = await createDeepa('BOSS');
    await get(await sessionFor(boss)).expect(401);
  });

  it.each([
    ['inactive', { status: 'INACTIVE' as const }],
    ['on hold', { status: 'ON_HOLD' as const }],
    ['suspended', { status: 'SUSPENDED' as const }],
    ['archived', { archivedAt: new Date() }],
  ])('stops at once for a vendor that is %s', async (_label, change) => {
    const v = await vendorWithMain({ preferredCities: ['Pune'] });
    const cookie = await signIn(v.email);
    await get(cookie).expect(200);
    await prisma.vendor.update({ where: { id: v.id }, data: change });
    await get(cookie).expect(401);
  });
});
