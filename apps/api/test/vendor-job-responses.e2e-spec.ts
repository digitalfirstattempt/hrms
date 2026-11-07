import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-879 (D-258 to D-260, F-146): a vendor accepts, shows interest in or declines a job it can see;
// staff read the answers on the job through their own scope. The portal and the staff route enforce it.
describe('Vendor job responses (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const respond = (cookie: string, id: string, body: object) =>
    http()
      .put(`/api/v1/vendor-portal/requirements/${id}/response`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientTheirs: string;

  async function vendor(label: string) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(clientId: string, title: string, assignTo?: string) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        location: 'Surat',
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    if (assignTo) {
      await prisma.vendorRequirement.create({
        data: {
          vendorId: assignTo,
          requirementId: row.id,
          assignedById: manager.id,
        },
      });
    }
    return row.id;
  }

  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const listed = (cookie: string, id: string, query = '') =>
    get(cookie, `/requirements/${id}/vendor-responses${query}`);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    clientMine = await client('Textiles', manager.id);
    clientTheirs = await client('Mills', other.id);
  });

  afterAll(async () => {
    await prisma.vendorJobResponse.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirementVendorPublicationChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a vendor answers, changes its answer in place and sees it on the job', async () => {
    const v = await vendor('Answers');
    const r = await job(clientMine, 'Answer job', v);
    const cookie = await vendorCookie(v);

    const before = await get(cookie, `/vendor-portal/requirements/${r}`);
    expect(before.body.myResponse).toBeNull();

    const first = await respond(cookie, r, {
      response: 'INTERESTED',
      note: '  Can start next week  ',
    }).expect(200);
    expect(first.body).toMatchObject({
      response: 'INTERESTED',
      note: 'Can start next week',
    });

    await respond(cookie, r, { response: 'ACCEPTED' }).expect(200);
    const after = await get(cookie, `/vendor-portal/requirements/${r}`);
    expect(after.body.myResponse).toMatchObject({
      response: 'ACCEPTED',
      note: null,
    });
    const listing = await get(
      cookie,
      '/vendor-portal/requirements?pageSize=100',
    );
    const mine = (
      listing.body.items as { id: string; myResponse: unknown }[]
    ).find((i) => i.id === r);
    expect(mine?.myResponse).toMatchObject({ response: 'ACCEPTED' });
    expect(
      await prisma.vendorJobResponse.count({
        where: { vendorId: v, requirementId: r },
      }),
    ).toBe(1);
  });

  it('refuses a bad body with a plain sentence', async () => {
    const v = await vendor('Bad');
    const r = await job(clientMine, 'Bad job', v);
    const cookie = await vendorCookie(v);
    await respond(cookie, r, { response: 'MAYBE' }).expect(400);
    await respond(cookie, r, {}).expect(400);
    await respond(cookie, r, {
      response: 'DECLINED',
      note: 'x'.repeat(501),
    }).expect(400);
    await get(cookie, `/vendor-portal/requirements/${r}`).then((res) =>
      expect(res.body.myResponse).toBeNull(),
    );
  });

  it('answers 404 for a job the vendor cannot see, a closed job and a missing job', async () => {
    const v = await vendor('Scope');
    const hidden = await job(clientMine, 'Hidden job');
    const closed = await job(clientMine, 'Closed job', v);
    await prisma.requirement.update({
      where: { id: closed },
      data: { status: 'CLOSED' },
    });
    const cookie = await vendorCookie(v);
    await respond(cookie, hidden, { response: 'ACCEPTED' }).expect(404);
    await respond(cookie, closed, { response: 'ACCEPTED' }).expect(404);
    await respond(cookie, randomUUID(), { response: 'ACCEPTED' }).expect(404);
    expect(
      await prisma.vendorJobResponse.count({
        where: { vendorId: v },
      }),
    ).toBe(0);
  });

  it("a published job takes answers from any vendor, and no vendor sees another vendor's answer", async () => {
    const a = await vendor('PubA');
    const b = await vendor('PubB');
    const r = await job(clientMine, 'Published job');
    await post(c.boss, `/requirements/${r}/vendor-publication`, {
      published: true,
    }).expect(200);
    try {
      const ca = await vendorCookie(a);
      const cb = await vendorCookie(b);
      await respond(ca, r, { response: 'DECLINED', note: 'Too far' }).expect(
        200,
      );
      const forB = await get(cb, `/vendor-portal/requirements/${r}`);
      expect(forB.body.myResponse).toBeNull();
      expect(JSON.stringify(forB.body)).not.toContain('Too far');
      await respond(cb, r, { response: 'INTERESTED' }).expect(200);
      const forA = await get(ca, `/vendor-portal/requirements/${r}`);
      expect(forA.body.myResponse).toMatchObject({ response: 'DECLINED' });
    } finally {
      await post(c.boss, `/requirements/${r}/vendor-publication`, {
        published: false,
      });
    }
  });

  it('staff read the answers on a job through their own scope', async () => {
    const a = await vendor('StaffA');
    const b = await vendor('StaffB');
    const d = await vendor('StaffC');
    const r = await job(clientMine, 'Staff job', a);
    for (const id of [b, d]) {
      await prisma.vendorRequirement.create({
        data: { vendorId: id, requirementId: r, assignedById: manager.id },
      });
    }
    await respond(await vendorCookie(a), r, { response: 'ACCEPTED' }).expect(
      200,
    );
    await respond(await vendorCookie(b), r, {
      response: 'DECLINED',
      note: 'Full plate',
    }).expect(200);

    const all = await listed(c.manager, r).expect(200);
    expect(all.body.total).toBe(2);
    expect(all.body.counts).toEqual({
      accepted: 1,
      interested: 0,
      declined: 1,
    });
    expect(all.body.items[0]).toEqual(
      expect.objectContaining({
        vendorName: expect.stringContaining('Deepa'),
        vendorCode: expect.any(Number),
      }),
    );
    // Names and codes only: nothing of the vendor's terms or contacts.
    expect(Object.keys(all.body.items[0]).sort()).toEqual([
      'note',
      'respondedAt',
      'response',
      'vendorCode',
      'vendorId',
      'vendorName',
    ]);

    const declined = await listed(c.boss, r, '?response=DECLINED').expect(200);
    expect(declined.body.total).toBe(1);
    expect(declined.body.items[0].note).toBe('Full plate');
    expect(declined.body.counts.accepted).toBe(1);
    await listed(c.boss, r, '?response=NOPE').expect(400);
    await listed(c.boss, r, '?pageSize=1').then((res) => {
      expect(res.body.items).toHaveLength(1);
      expect(res.body.total).toBe(2);
    });
  });

  it('keeps staff out of jobs outside their scope and out of the vendor route', async () => {
    const v = await vendor('Guard');
    const r = await job(clientTheirs, 'Their job', v);
    const rMine = await job(clientMine, 'My job');
    const cookie = await vendorCookie(v);
    await respond(cookie, r, { response: 'ACCEPTED' }).expect(200);

    await listed(c.other, r).expect(200);
    await listed(c.manager, r).expect(404);
    await listed(c.rec, r).expect(404);
    await listed(c.accounts, r).expect(403);
    await listed(c.manager, randomUUID()).expect(404);
    const empty = await listed(c.manager, rMine).expect(200);
    expect(empty.body).toMatchObject({
      total: 0,
      counts: { accepted: 0, interested: 0, declined: 0 },
    });
    // A staff session cannot answer for a vendor, and a vendor session cannot read the staff route.
    await respond(c.boss, r, { response: 'ACCEPTED' }).expect(401);
    await listed(cookie, r).expect(401);
  });
});
