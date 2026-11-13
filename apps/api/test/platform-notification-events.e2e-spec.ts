import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createNotifications } from './../src/common/create-notifications.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1633 (D-1180): only a platform admin reads or sets the platform-wide bell switches, a required kind cannot be
// switched off, and an off kind writes no notice. The table is shared with other spec files, so the switched kind is
// one nobody else tests and it is put back at the end.
const KIND = 'REWARD_CLAIMED' as const;

describe('Platform notification events (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: TestUser;
  let plainPlatformOwner: TestUser;
  let recipient: TestUser;

  const get = async (user: TestUser) =>
    request(app.getHttpServer())
      .get('/api/v1/platform/notification-events')
      .set('Cookie', await sessionFor(user));

  const put = async (user: TestUser, kind: string, body: object) =>
    request(app.getHttpServer())
      .put(`/api/v1/platform/notification-events/${kind}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'e2e')
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    admin = await createDeepa('BOSS', null, { platformAdmin: true });
    plainPlatformOwner = await createDeepa('BOSS');
    recipient = await createDeepa('MANAGER', admin.id);
  });

  afterAll(async () => {
    await prisma.platformNotificationEvent.deleteMany({
      where: { kind: KIND },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('only a platform admin reads or changes the switches', async () => {
    for (const user of [plainPlatformOwner, recipient]) {
      expect((await get(user)).status).toBe(403);
      expect((await put(user, KIND, { enabled: false })).status).toBe(403);
    }
    const res = await get(admin);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(10);
  });

  it('a required kind cannot be switched off', async () => {
    const res = await put(admin, 'AGENCY_REQUEST_PENDING', { enabled: false });
    expect(res.status).toBe(400);
  });

  it('an unknown kind is refused', async () => {
    expect((await put(admin, 'NOPE', { enabled: false })).status).toBe(400);
  });

  it('an off kind writes no notice, and on writes it again', async () => {
    const row = { userId: recipient.id, kind: KIND, message: 'm' };
    try {
      expect((await put(admin, KIND, { enabled: false })).status).toBe(200);
      const off = (await get(admin)).body.items.find(
        (i: { kind: string }) => i.kind === KIND,
      );
      expect(off.enabled).toBe(false);
      expect(await createNotifications(prisma, [row])).toBe(0);
    } finally {
      expect((await put(admin, KIND, { enabled: true })).status).toBe(200);
    }
    expect(await createNotifications(prisma, [row])).toBe(1);
  });
});
