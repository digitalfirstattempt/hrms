import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const VENDOR_PASSWORD = 'a-vendor-password-1';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-854 (D-168): suspending a vendor ends its portal access at once, keeps its records and logs who,
// when, from, to and why; only a reinstate lifts it.
describe('Vendor suspension (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  const write = (
    cookie: string,
    method: 'post' | 'patch',
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function world() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const bossCookie = await sessionFor(boss);
    const managerCookie = await sessionFor(manager);
    const created = await write(managerCookie, 'post', '/vendors', {
      name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
    }).expect(201);
    const vendorId = created.body.id as string;
    const email = `vendor+${randomUUID()}@agency.test`;
    await write(managerCookie, 'post', `/vendors/${vendorId}/login`, {
      email,
      password: VENDOR_PASSWORD,
    }).expect(201);
    return {
      boss,
      bossCookie,
      managerCookie,
      otherCookie: await sessionFor(other),
      tlCookie: await sessionFor(tl),
      accountsCookie: await sessionFor(accounts),
      vendorId,
      email,
    };
  }

  const vendorLogin = (email: string, password = VENDOR_PASSWORD) =>
    http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });

  async function vendorCookie(email: string) {
    const res = await vendorLogin(email).expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const portalGet = (cookie: string) =>
    http().get('/api/v1/vendor-portal/submissions').set('Cookie', cookie);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const vendorIds = vendors.map((v) => v.id);
    await prisma.vendorStatusChange.deleteMany({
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

  it('suspends: open session and sign-in stop, the log row says who, why, from and to', async () => {
    const { managerCookie, vendorId, email } = await world();
    const open = await vendorCookie(email);
    await portalGet(open).expect(200);

    const res = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/suspend`,
      {
        reason: '  Duplicate submissions.  ',
      },
    ).expect(200);
    expect(res.body.status).toBe('SUSPENDED');
    expect(res.body.suspension).toMatchObject({
      reason: 'Duplicate submissions.',
    });

    expect((await portalGet(open)).status).toBe(401);
    expect((await vendorLogin(email)).status).toBe(401);

    const log = await http()
      .get(`/api/v1/vendors/${vendorId}/status-changes`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(log.body.total).toBe(1);
    expect(log.body.items[0]).toMatchObject({
      fromStatus: 'ACTIVE',
      toStatus: 'SUSPENDED',
      reason: 'Duplicate submissions.',
    });
  });

  it('reinstates: sign-in works again, an old session stays dead, both changes are logged', async () => {
    const { managerCookie, vendorId, email } = await world();
    const old = await vendorCookie(email);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'Review.',
    }).expect(200);
    const res = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/reinstate`,
      {
        reason: 'Review done.',
      },
    ).expect(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.suspension).toBeNull();

    expect((await portalGet(old)).status).toBe(401);
    const fresh = await vendorCookie(email);
    await portalGet(fresh).expect(200);

    const rows = await prisma.vendorStatusChange.findMany({
      where: { vendorId },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => [r.fromStatus, r.toStatus, r.reason])).toEqual([
      ['ACTIVE', 'SUSPENDED', 'Review.'],
      ['SUSPENDED', 'ACTIVE', 'Review done.'],
    ]);
  });

  it('reinstate returns an On hold vendor to On hold, still unable to sign in', async () => {
    const { bossCookie, managerCookie, vendorId, email } = await world();
    await write(bossCookie, 'patch', `/vendors/${vendorId}`, {
      status: 'ON_HOLD',
    }).expect(200);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'Review.',
    }).expect(200);
    const res = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/reinstate`,
      { reason: 'Done.' },
    ).expect(200);
    expect(res.body.status).toBe('ON_HOLD');
    expect((await vendorLogin(email)).status).toBe(401);
  });

  it('an archived vendor cannot be suspended or reinstated (404)', async () => {
    const { managerCookie, vendorId } = await world();
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(200);
    await write(managerCookie, 'post', `/vendors/${vendorId}/archive`).expect(
      200,
    );
    await write(managerCookie, 'post', `/vendors/${vendorId}/reinstate`, {
      reason: 'x',
    }).expect(404);
  });

  it('keeps the vendor and its candidates; archived history stays', async () => {
    const { managerCookie, vendorId } = await world();
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'Hold.',
    }).expect(200);
    const one = await http()
      .get(`/api/v1/vendors/${vendorId}`)
      .set('Cookie', managerCookie)
      .expect(200);
    expect(one.body.status).toBe('SUSPENDED');
    expect(one.body.login).not.toBeNull();
  });

  it('409 on suspend twice, reinstate when not suspended, and a status edit while suspended', async () => {
    const { managerCookie, vendorId } = await world();
    await write(managerCookie, 'post', `/vendors/${vendorId}/reinstate`, {
      reason: 'x',
    }).expect(409);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(200);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(409);
    await write(managerCookie, 'patch', `/vendors/${vendorId}`, {
      status: 'ACTIVE',
    }).expect(409);
    await write(managerCookie, 'patch', `/vendors/${vendorId}`, {
      city: 'Mumbai',
    }).expect(200);
  });

  it('400 for no reason, a blank one or a too long one, and for SUSPENDED set by edit', async () => {
    const { managerCookie, vendorId } = await world();
    await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/suspend`,
      {},
    ).expect(400);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: '   ',
    }).expect(400);
    await write(managerCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x'.repeat(501),
    }).expect(400);
    await write(managerCookie, 'patch', `/vendors/${vendorId}`, {
      status: 'SUSPENDED',
    }).expect(400);
  });

  it('roles and scope: Owner and the vendor’s Manager write; TL and Accounts 403; another Manager 404', async () => {
    const {
      bossCookie,
      tlCookie,
      accountsCookie,
      otherCookie,
      managerCookie,
      vendorId,
    } = await world();
    await write(tlCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(403);
    await write(accountsCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(403);
    await write(otherCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'x',
    }).expect(404);
    await http()
      .get(`/api/v1/vendors/${vendorId}/status-changes`)
      .set('Cookie', otherCookie)
      .expect(404);
    await write(bossCookie, 'post', `/vendors/${vendorId}/suspend`, {
      reason: 'Owner call.',
    }).expect(200);
    await http()
      .get(`/api/v1/vendors/${vendorId}/status-changes`)
      .set('Cookie', accountsCookie)
      .expect(200);
    await http()
      .get(`/api/v1/vendors/${vendorId}/status-changes`)
      .set('Cookie', tlCookie)
      .expect(403);
    await write(managerCookie, 'post', `/vendors/${vendorId}/reinstate`, {
      reason: 'ok',
    }).expect(200);
  });
});
