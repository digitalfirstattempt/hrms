import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
  logInterested,
} from './helpers.js';

const PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1141 (F-153, D-903): the main login sets a per-seat cap on open submissions; the API refuses a seat over it.
describe('Vendor seat submission caps (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];
  let clientId: string;
  let boss: TestUser;
  let manager: TestUser;
  let staff: string;

  const http = () => request(app.getHttpServer());
  const portal = (
    method: 'get' | 'post',
    cookie: string,
    path: string,
    body: object = {},
  ) => {
    const r = http()
      [method](`/api/v1/vendor-portal${path}`)
      .set('Cookie', cookie);
    return method === 'get' ? r : r.set('X-Requested-With', 'fetch').send(body);
  };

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

  async function vendorWithMain() {
    const email = `main+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${run} ${randomUUID().slice(0, 6)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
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
    return { id: vendor.id, main: await signIn(email) };
  }

  async function seat(main: string, body: object = {}) {
    const email = `seat+${randomUUID()}@agency.test`;
    const res = await portal('post', main, '/seats', {
      name: 'Deepa Seat',
      email,
      password: PASSWORD,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; maxOpenSubmissions: number | null };
  }

  async function job() {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `Seat cap job ${run}`,
        createdById: manager.id,
        location: 'Surat',
        description: 'Deepa job',
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }

  async function candidate(vendorId: string, seatId: string | null) {
    const row = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
        submittedByVendorUserId: seatId,
      },
      select: { id: true },
    });
    candidateIds.push(row.id);
    await logInterested(prisma, row.id);
    return row.id;
  }

  const submit = (candidateId: string, requirementId: string) =>
    http()
      .post('/api/v1/submissions')
      .set('Cookie', staff)
      .set('X-Requested-With', 'fetch')
      .send({ candidateId, requirementId });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    staff = await sessionFor(manager);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
  });

  afterAll(async () => {
    const subs = await prisma.submission.findMany({
      where: { candidateId: { in: candidateIds } },
      select: { id: true },
    });
    const ids = subs.map((s) => s.id);
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: ids } },
    });
    await prisma.submission.deleteMany({ where: { id: { in: ids } } });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { id: { in: candidateIds } } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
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
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: [clientId] } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('refuses a seat over its cap, leaves other seats and the main login free, and frees the slot when one closes', async () => {
    const v = await vendorWithMain();
    const s1 = await seat(v.main, { maxOpenSubmissions: 2 });
    const s2 = await seat(v.main);
    expect(s1.maxOpenSubmissions).toBe(2);
    expect(s2.maxOpenSubmissions).toBeNull();
    const r = await job();
    const first = await submit(await candidate(v.id, s1.id), r).expect(201);
    await submit(await candidate(v.id, s1.id), r).expect(201);
    const refused = await submit(await candidate(v.id, s1.id), r);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('recruiter seat');
    expect(refused.body.message).toContain('limit 2');
    await submit(await candidate(v.id, s2.id), r).expect(201);
    await submit(await candidate(v.id, null), r).expect(201);

    const list = await portal('get', v.main, '/seats').expect(200);
    const row = (id: string) =>
      (
        list.body.items as {
          id: string;
          openSubmissions: number;
          maxOpenSubmissions: number | null;
        }[]
      ).find((i) => i.id === id)!;
    expect(row(s1.id)).toMatchObject({
      openSubmissions: 2,
      maxOpenSubmissions: 2,
    });
    expect(row(s2.id)).toMatchObject({
      openSubmissions: 1,
      maxOpenSubmissions: null,
    });

    await prisma.submission.update({
      where: { id: first.body.id },
      data: { stage: 'DROPPED' },
    });
    await submit(await candidate(v.id, s1.id), r).expect(201);
  });

  it('the main login sets, raises and clears a cap; bad values are 400; another vendor or a seat cannot', async () => {
    const v = await vendorWithMain();
    const other = await vendorWithMain();
    const s = await seat(v.main);
    const r = await job();
    await submit(await candidate(v.id, s.id), r).expect(201);

    const signedInEmail = (
      await prisma.vendorUser.findUniqueOrThrow({
        where: { id: s.id },
        select: { email: true },
      })
    ).email;
    const signedInCookie = await signIn(signedInEmail);
    await portal('get', signedInCookie, '/auth/me').expect(200);
    const set = await portal('post', v.main, `/seats/${s.id}/cap`, {
      maxOpenSubmissions: 1,
    }).expect(200);
    // A limit change moves updatedAt (the session ver), so the recruiter is signed out.
    await portal('get', signedInCookie, '/auth/me').expect(401);
    expect(set.body).toMatchObject({
      maxOpenSubmissions: 1,
      openSubmissions: 1,
    });
    await submit(await candidate(v.id, s.id), r).expect(409);

    await portal('post', v.main, `/seats/${s.id}/cap`, {
      maxOpenSubmissions: 2,
    }).expect(200);
    await submit(await candidate(v.id, s.id), r).expect(201);
    const cleared = await portal('post', v.main, `/seats/${s.id}/cap`, {
      maxOpenSubmissions: null,
    }).expect(200);
    expect(cleared.body.maxOpenSubmissions).toBeNull();
    await submit(await candidate(v.id, s.id), r).expect(201);

    for (const bad of [0, -1, 1.5, '3', 100001]) {
      await portal('post', v.main, `/seats/${s.id}/cap`, {
        maxOpenSubmissions: bad,
      }).expect(400);
    }
    await portal('post', v.main, `/seats/${s.id}/cap`, {}).expect(400);
    await portal('post', v.main, '/seats', {
      name: 'Deepa',
      email: `x+${randomUUID()}@agency.test`,
      password: PASSWORD,
      maxOpenSubmissions: 0,
    }).expect(400);
    await portal('post', other.main, `/seats/${s.id}/cap`, {
      maxOpenSubmissions: 5,
    }).expect(404);

    const seatEmail = (
      await prisma.vendorUser.findUniqueOrThrow({
        where: { id: s.id },
        select: { email: true },
      })
    ).email;
    const seatCookie = await signIn(seatEmail);
    await portal('post', seatCookie, `/seats/${s.id}/cap`, {
      maxOpenSubmissions: 9,
    }).expect(403);

    const events = await prisma.vendorSeatEvent.findMany({
      where: { seatId: s.id },
      select: { kind: true },
    });
    expect(events.filter((e) => e.kind === 'CAP_CHANGED')).toHaveLength(3);
  });

  it('a cap cannot sit on a main login (database check)', async () => {
    const v = await vendorWithMain();
    await expect(
      prisma.vendorUser.updateMany({
        where: { vendorId: v.id, isMain: true },
        data: { maxOpenSubmissions: 3 },
      }),
    ).rejects.toThrow();
  });

  it('two parallel submits for a seat one under its cap let one through', async () => {
    const v = await vendorWithMain();
    const s = await seat(v.main, { maxOpenSubmissions: 1 });
    const r = await job();
    const a = await candidate(v.id, s.id);
    const b = await candidate(v.id, s.id);
    const results = await Promise.all([submit(a, r), submit(b, r)]);
    expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
  });
});
