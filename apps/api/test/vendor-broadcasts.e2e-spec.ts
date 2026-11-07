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

// T-890 (D-300 to D-302, F-157): staff notify chosen vendors about a job; each vendor sees only its
// own copy and its first open is the read receipt staff see. Scope: Owner and Manager only.
describe('Vendor broadcasts (e2e)', () => {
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

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientTheirs: string;

  async function vendor(label: string, owner = manager, status = 'ACTIVE') {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: boss.id,
        status: status as 'ACTIVE',
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(
    clientId: string,
    title: string,
    opts: { assignTo?: string[]; status?: 'OPEN' | 'CLOSED' } = {},
  ) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        location: 'Surat',
        status: opts.status ?? 'OPEN',
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    for (const vendorId of opts.assignTo ?? []) {
      await prisma.vendorRequirement.create({
        data: { vendorId, requirementId: row.id, assignedById: manager.id },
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
    await prisma.vendorBroadcastRecipient.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorBroadcast.deleteMany({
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

  it('sends to chosen vendors, tracks sent and seen, and each vendor sees only its own copy', async () => {
    const a = await vendor('Alpha');
    const b = await vendor('Beta');
    const r = await job(clientMine, 'Broadcast job', { assignTo: [a, b] });
    const cookieA = await vendorCookie(a);
    const cookieB = await vendorCookie(b);

    const sent = await post(c.manager, '/vendor-broadcasts', {
      requirementId: r,
      kind: 'NEW_JOB',
      vendorIds: [a, b],
      message: '  Urgent, two openings  ',
    }).expect(201);
    expect(sent.body).toMatchObject({
      kind: 'NEW_JOB',
      jobTitle: `Broadcast job ${run}`,
      message: 'Urgent, two openings',
      recipientCount: 2,
      seenCount: 0,
    });
    const id = sent.body.id as string;

    const mine = await get(cookieA, '/vendor-portal/broadcasts').expect(200);
    expect(mine.body).toMatchObject({ total: 1, unread: 1 });
    expect(mine.body.items[0]).toMatchObject({
      id,
      kind: 'NEW_JOB',
      jobTitle: `Broadcast job ${run}`,
      seenAt: null,
      requirementId: r,
    });
    expect(Object.keys(mine.body.items[0]).sort()).toEqual(
      [
        'id',
        'jobTitle',
        'kind',
        'message',
        'requirementId',
        'seenAt',
        'sentAt',
      ].sort(),
    );

    const opened = await post(
      cookieA,
      `/vendor-portal/broadcasts/${id}/seen`,
    ).expect(200);
    expect(opened.body.seenAt).not.toBeNull();
    const again = await post(
      cookieA,
      `/vendor-portal/broadcasts/${id}/seen`,
    ).expect(200);
    expect(again.body.seenAt).toBe(opened.body.seenAt);
    expect(
      (await get(cookieA, '/vendor-portal/broadcasts?unread=true')).body,
    ).toMatchObject({ total: 0, unread: 0 });

    const detail = await get(c.manager, `/vendor-broadcasts/${id}`).expect(200);
    expect(detail.body).toMatchObject({ recipientCount: 2, seenCount: 1 });
    const recipients = await get(
      c.manager,
      `/vendor-broadcasts/${id}/recipients`,
    ).expect(200);
    expect(recipients.body.total).toBe(2);
    expect(
      Object.fromEntries(
        (recipients.body.items as { vendorId: string; delivery: string }[]).map(
          (i) => [i.vendorId, i.delivery],
        ),
      ),
    ).toEqual({ [a]: 'SEEN', [b]: 'SENT' });
    const unseen = await get(
      c.manager,
      `/vendor-broadcasts/${id}/recipients?delivery=SENT`,
    ).expect(200);
    expect(
      unseen.body.items.map((i: { vendorId: string }) => i.vendorId),
    ).toEqual([b]);
    const listed = await get(
      c.manager,
      `/vendor-broadcasts?requirementId=${r}`,
    ).expect(200);
    expect(listed.body.items[0]).toMatchObject({
      id,
      recipientCount: 2,
      seenCount: 1,
    });

    // Beta still has it unread, and cannot open Alpha's copy of someone else's id.
    expect((await get(cookieB, '/vendor-portal/broadcasts')).body.unread).toBe(
      1,
    );
    await post(
      cookieB,
      `/vendor-portal/broadcasts/${randomUUID()}/seen`,
    ).expect(404);
  });

  it('a closed job the vendor can no longer open has no requirementId, and JOB_CLOSED needs a closed job', async () => {
    const v = await vendor('Closing');
    const r = await job(clientMine, 'Closing job', { assignTo: [v] });
    const cookie = await vendorCookie(v);
    const body = { requirementId: r, kind: 'JOB_CLOSED', vendorIds: [v] };
    await post(c.manager, '/vendor-broadcasts', body).expect(400);
    await prisma.requirement.update({
      where: { id: r },
      data: { status: 'CLOSED' },
    });
    await post(c.manager, '/vendor-broadcasts', body).expect(201);
    await post(c.manager, '/vendor-broadcasts', {
      ...body,
      kind: 'JOB_UPDATED',
    }).expect(400);
    const mine = await get(cookie, '/vendor-portal/broadcasts').expect(200);
    expect(mine.body.items[0]).toMatchObject({
      kind: 'JOB_CLOSED',
      requirementId: null,
    });
  });

  it('refuses a job of an archived client, and announcing an archived job as closed', async () => {
    const v = await vendor('Archived');
    const archivedClient = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Archived`,
        managerId: manager.id,
        createdById: boss.id,
        archivedAt: new Date(),
      },
      select: { id: true },
    });
    clientIds.push(archivedClient.id);
    const r = await job(archivedClient.id, 'Archived client job', {
      assignTo: [v],
    });
    await post(c.manager, '/vendor-broadcasts', {
      requirementId: r,
      kind: 'NEW_JOB',
      vendorIds: [v],
    }).expect(400);
    const closed = await job(clientMine, 'Archived closed job', {
      assignTo: [v],
      status: 'CLOSED',
    });
    await prisma.requirement.update({
      where: { id: closed },
      data: { archivedAt: new Date() },
    });
    await post(c.manager, '/vendor-broadcasts', {
      requirementId: closed,
      kind: 'JOB_CLOSED',
      vendorIds: [v],
    }).expect(400);
  });

  it('refuses vendors that are unshared, inactive, outside scope or repeated, and a bad body', async () => {
    const shared = await vendor('Shared');
    const unshared = await vendor('Unshared');
    const inactive = await vendor('Inactive', manager, 'INACTIVE');
    const theirs = await vendor('Theirs', other);
    const r = await job(clientMine, 'Strict job', {
      assignTo: [shared, inactive, theirs],
    });
    const send = (vendorIds: string[], extra: object = {}) =>
      post(c.manager, '/vendor-broadcasts', {
        requirementId: r,
        kind: 'NEW_JOB',
        vendorIds,
        ...extra,
      });
    const noShare = await send([shared, unshared]).expect(400);
    expect(noShare.body.message).toContain(
      'Share the job with these vendors first',
    );
    await send([inactive]).expect(400);
    await send([theirs]).expect(404);
    await send([randomUUID()]).expect(404);
    await send([]).expect(400);
    await send([shared, shared]).expect(400);
    await send([shared], { message: 'x'.repeat(1001) }).expect(400);
    await send([shared], { kind: 'LOUD' }).expect(400);
    // A job still waiting for approval is not visible to vendors, so it cannot be announced.
    await prisma.requirement.update({
      where: { id: r },
      data: { approvalStatus: 'PENDING' },
    });
    await send([shared]).expect(400);
    await prisma.requirement.update({
      where: { id: r },
      data: { approvalStatus: 'APPROVED' },
    });
    expect(
      await prisma.vendorBroadcast.count({ where: { requirementId: r } }),
    ).toBe(0);
    // A job published to all vendors reaches an active vendor with no assignment.
    await prisma.requirement.update({
      where: { id: r },
      data: { publishedToVendors: true },
    });
    await send([unshared]).expect(201);
  });

  it('scopes staff by client manager and refuses other roles', async () => {
    const v = await vendor('Scoped');
    const r = await job(clientMine, 'Scoped job', { assignTo: [v] });
    const made = await post(c.manager, '/vendor-broadcasts', {
      requirementId: r,
      kind: 'NEW_JOB',
      vendorIds: [v],
    }).expect(201);
    const id = made.body.id as string;

    // Another Manager (other client) cannot send about it, read it or see it listed.
    await post(c.other, '/vendor-broadcasts', {
      requirementId: r,
      kind: 'NEW_JOB',
      vendorIds: [v],
    }).expect(404);
    await get(c.other, `/vendor-broadcasts/${id}`).expect(404);
    await get(c.other, `/vendor-broadcasts/${id}/recipients`).expect(404);
    expect(
      (await get(c.other, `/vendor-broadcasts?requirementId=${r}`)).body.total,
    ).toBe(0);
    // A Manager cannot send about another Manager's job either.
    const foreign = await job(clientTheirs, 'Foreign job');
    await post(c.manager, '/vendor-broadcasts', {
      requirementId: foreign,
      kind: 'NEW_JOB',
      vendorIds: [v],
    }).expect(404);
    // The Owner sees everything.
    await get(c.boss, `/vendor-broadcasts/${id}`).expect(200);
    // Other roles: 403.
    for (const role of ['accounts', 'tl', 'rec']) {
      await get(c[role], '/vendor-broadcasts').expect(403);
      await get(c[role], `/vendor-broadcasts/${id}`).expect(403);
      await post(c[role], '/vendor-broadcasts', {}).expect(403);
    }
  });

  it('keeps the portal and staff sessions apart', async () => {
    const v = await vendor('Apart');
    const cookie = await vendorCookie(v);
    await get(c.manager, '/vendor-portal/broadcasts').expect(401);
    await get(cookie, '/vendor-broadcasts').expect(401);
    await http().get('/api/v1/vendor-portal/broadcasts').expect(401);
  });
});
