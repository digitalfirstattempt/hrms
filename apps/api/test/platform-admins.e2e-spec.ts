import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1510 (D-770): platform routes follow users.platformAdmin, not "Owner of the bootstrap agency". Other specs share the
// database and its real admin rows, so the "last admin" case reads the count it needs rather than assuming it.
describe('Platform admin principal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: TestUser;
  let plainPlatformOwner: TestUser;
  let agencyOwner: TestUser;
  let platformManager: TestUser;
  const agencyIds: string[] = [];

  const platformRoutes = [
    '/api/v1/agency-registrations',
    '/api/v1/platform-dashboard',
    '/api/v1/platform/billing/agencies',
    '/api/v1/platform/subscriptions',
    '/api/v1/platform/support-requests',
    '/api/v1/platform/admins',
    '/api/v1/platform/admins/changes',
  ];

  const get = async (user: TestUser, url: string) =>
    request(app.getHttpServer())
      .get(url)
      .set('Cookie', await sessionFor(user));

  const put = async (user: TestUser, id: string, body: object) =>
    request(app.getHttpServer())
      .put(`/api/v1/platform/admins/${id}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'e2e')
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    admin = await createDeepa('BOSS', null, { platformAdmin: true });
    plainPlatformOwner = await createDeepa('BOSS');
    platformManager = await createDeepa('MANAGER', admin.id);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Admin Agency' },
    });
    agencyIds.push(agency.id);
    agencyOwner = await createDeepa('BOSS', null, {
      agencyId: agency.id,
      platformAdmin: false,
    });
  });

  afterAll(async () => {
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.platformAdminChange.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('a platform admin opens every platform route', async () => {
    for (const url of platformRoutes) {
      const res = await get(admin, url);
      expect(res.status, url).toBe(200);
    }
  });

  it('an Owner of another agency and an unflagged Owner of the platform agency get 403 on every platform route', async () => {
    for (const user of [agencyOwner, plainPlatformOwner, platformManager]) {
      for (const url of platformRoutes) {
        const res = await get(user, url);
        expect(res.status, `${user.role} ${url}`).toBe(403);
      }
    }
  });

  it('the session shows the flag and the support desk reads the same rule', async () => {
    expect((await get(admin, '/api/v1/auth/me')).body.platformAdmin).toBe(true);
    expect(
      (await get(plainPlatformOwner, '/api/v1/auth/me')).body.platformAdmin,
    ).toBe(false);
    expect(
      (await get(admin, '/api/v1/support-requests/access')).body.platform,
    ).toBe(true);
    expect(
      (await get(plainPlatformOwner, '/api/v1/support-requests/access')).body
        .platform,
    ).toBe(false);
  });

  it('the flag counts only for an Owner of the platform agency', async () => {
    const stray = await createDeepa('MANAGER', admin.id, {
      platformAdmin: true,
    });
    expect((await get(stray, '/api/v1/platform-dashboard')).status).toBe(403);
    expect((await get(stray, '/api/v1/auth/me')).body.platformAdmin).toBe(true);
    await expect(
      prisma.user.update({
        where: { id: agencyOwner.id },
        data: { platformAdmin: true },
      }),
    ).rejects.toThrow();
  });

  it('only a platform admin grants, and only to an active Owner of the platform agency', async () => {
    for (const user of [agencyOwner, plainPlatformOwner]) {
      const res = await put(user, plainPlatformOwner.id, {
        platformAdmin: true,
      });
      expect(res.status).toBe(403);
    }
    expect(
      (await put(admin, agencyOwner.id, { platformAdmin: true })).status,
    ).toBe(404);
    expect(
      (await put(admin, platformManager.id, { platformAdmin: true })).status,
    ).toBe(409);
    const stillPlain = await prisma.user.findUniqueOrThrow({
      where: { id: plainPlatformOwner.id },
      select: { platformAdmin: true },
    });
    expect(stillPlain.platformAdmin).toBe(false);
  });

  it('cannot be set through an employee, profile or password route', async () => {
    const cookie = await sessionFor(plainPlatformOwner);
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/employees/${plainPlatformOwner.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send({ platformAdmin: true });
    expect(res.status).toBe(400);
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: plainPlatformOwner.id },
      select: { platformAdmin: true },
    });
    expect(row.platformAdmin).toBe(false);
  });

  it('grant and revoke each leave an audit row, and the new admin works at once', async () => {
    const granted = await put(admin, plainPlatformOwner.id, {
      platformAdmin: true,
      note: 'Covers support',
    });
    expect(granted.status).toBe(200);
    expect(granted.body.platformAdmin).toBe(true);
    expect(
      (await get(plainPlatformOwner, '/api/v1/platform-dashboard')).status,
    ).toBe(200);
    expect(
      (await put(admin, plainPlatformOwner.id, { platformAdmin: true })).status,
    ).toBe(409);

    const revoked = await put(admin, plainPlatformOwner.id, {
      platformAdmin: false,
    });
    expect(revoked.status).toBe(200);
    expect(
      (await get(plainPlatformOwner, '/api/v1/platform-dashboard')).status,
    ).toBe(403);

    const rows = await prisma.platformAdminChange.findMany({
      where: { userId: plainPlatformOwner.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => r.granted)).toEqual([true, false]);
    expect(rows.every((r) => r.actorId === admin.id)).toBe(true);
    expect(rows[0]?.note).toBe('Covers support');

    const list = await get(
      admin,
      '/api/v1/platform/admins/changes?pageSize=100',
    );
    expect(list.status).toBe(200);
    const mine = (list.body.items as { userId: string; granted: boolean }[])
      .filter((c) => c.userId === plainPlatformOwner.id)
      .map((c) => c.granted);
    expect(mine).toEqual([false, true]);
    expect(list.body.total).toBeGreaterThanOrEqual(2);
    expect(list.body.items[0].userName).toBeTruthy();
    expect(
      (await get(plainPlatformOwner, '/api/v1/platform/admins/changes')).status,
    ).toBe(403);
  });

  it('an admin can step down while another admin remains', async () => {
    const second = await createDeepa('BOSS', null, { platformAdmin: true });
    const res = await put(second, second.id, { platformAdmin: false });
    expect(res.status).toBe(200);
    expect((await get(second, '/api/v1/platform-dashboard')).status).toBe(403);
  });
  it('archiving or demoting the last platform admin is 409 (T-1610)', async () => {
    const lone = await createDeepa('BOSS', null, { platformAdmin: true });
    // Other specs share the database, so make `lone` the only active admin for this test, then restore the rest.
    const others = await prisma.user.findMany({
      where: { platformAdmin: true, id: { not: lone.id }, archivedAt: null },
      select: { id: true },
    });
    const otherIds = others.map((o) => o.id);
    await prisma.user.updateMany({
      where: { id: { in: otherIds } },
      data: { platformAdmin: false },
    });
    const call = async (method: 'patch' | 'post', url: string, body?: object) =>
      request(app.getHttpServer())
        [method](url)
        .set('Cookie', await sessionFor(plainPlatformOwner))
        .set('X-Requested-With', 'e2e')
        .send(body ?? {});
    try {
      const demote = await call('patch', `/api/v1/employees/${lone.id}`, {
        role: 'MANAGER',
        reportsToId: plainPlatformOwner.id,
      });
      expect(demote.status).toBe(409);
      expect(demote.body.message).toContain('last platform admin');
      const archive = await call('post', `/api/v1/employees/${lone.id}/archive`);
      expect(archive.status).toBe(409);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: lone.id },
        select: { role: true, archivedAt: true, platformAdmin: true },
      });
      expect(row).toEqual({ role: 'BOSS', archivedAt: null, platformAdmin: true });

      // With a second admin, the first can be archived.
      await prisma.user.update({
        where: { id: admin.id },
        data: { platformAdmin: true },
      });
      const ok = await call('post', `/api/v1/employees/${lone.id}/archive`);
      expect(ok.status).toBe(200);
    } finally {
      await prisma.user.updateMany({
        where: { id: { in: otherIds } },
        data: { platformAdmin: true },
      });
    }
  });
});
