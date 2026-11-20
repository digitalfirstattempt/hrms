import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import type { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  testPasswordHash,
  useOwnAgency,
  userIds,
} from './helpers.js';

// T-2168 (D-2168): the agency Owner reads the notification email send log (`GET /notification-events/emails`): when,
// to whom, which kind, how it stands and why it failed, paged and filtered by kind, status and India day. Every other
// role is 403 and another agency's emails never show. The file has its own agency, so its counts are exact.
describe('Notification email send log (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let outsiderId: string;

  const list = async (user: TestUser, query: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/api/v1/notification-events/emails')
      .query(query)
      .set('Cookie', await sessionFor(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    const outsider = await prisma.user.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await testPasswordHash(),
        role: 'TL',
      },
      select: { id: true },
    });
    outsiderId = outsider.id;
    userIds.push(outsiderId);
    const email = (
      over: Pick<Prisma.NotificationEmailCreateManyInput, 'agencyId' | 'kind'> &
        Partial<Prisma.NotificationEmailCreateManyInput>,
    ): Prisma.NotificationEmailCreateManyInput => ({
      subject: 'A task for you',
      text: 'Open the app to see it.',
      cc: [],
      ...over,
    });
    await prisma.notificationEmail.createMany({
      data: [
        email({
          agencyId,
          userId: tl.id,
          kind: 'TASK_ASSIGNED',
          status: 'SENT',
          sentAt: new Date('2026-11-10T06:00:00.000Z'),
          createdAt: new Date('2026-11-10T05:59:00.000Z'),
          cc: ['desk@example.test'],
        }),
        email({
          agencyId,
          userId: recruiter.id,
          kind: 'TASK_ASSIGNED',
          status: 'FAILED',
          error: 'The mail server refused the message.',
          // 11 Nov 00:30 in India.
          createdAt: new Date('2026-11-10T19:00:00.000Z'),
        }),
        email({
          agencyId,
          userId: manager.id,
          kind: 'LEAVE_ASKED',
          status: 'SKIPPED',
          error: 'Email is not set up.',
          reminder: true,
          createdAt: new Date('2026-11-12T05:00:00.000Z'),
        }),
        email({
          agencyId: BOOTSTRAP_AGENCY_ID,
          userId: outsiderId,
          kind: 'TASK_ASSIGNED',
          status: 'SENT',
          createdAt: new Date('2026-11-10T05:00:00.000Z'),
        }),
      ],
    });
  });

  afterAll(async () => {
    await prisma.notificationEmail.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('only the Owner reads the send log', async () => {
    for (const user of [manager, accounts, tl, recruiter]) {
      expect((await list(user)).status).toBe(403);
    }
    expect((await list(boss)).status).toBe(200);
  });

  it("lists the agency's emails newest first, never another agency's or the text", async () => {
    const res = await list(boss);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.page).toBe(1);
    const items = res.body.items as Record<string, unknown>[];
    expect(items.map((i) => i.status)).toEqual(['SKIPPED', 'FAILED', 'SENT']);
    expect(items[0]).toMatchObject({
      kind: 'LEAVE_ASKED',
      reminder: true,
      recipientEmail: manager.email,
      toVendor: false,
      error: 'Email is not set up.',
      sentAt: null,
    });
    expect(items[2]).toMatchObject({
      recipientEmail: tl.email,
      ccCount: 1,
      sentAt: '2026-11-10T06:00:00.000Z',
    });
    expect(items[0]).not.toHaveProperty('text');
  });

  it('filters by kind, status and India day, and pages', async () => {
    const kind = await list(boss, { kind: 'TASK_ASSIGNED' });
    expect(kind.body.total).toBe(2);
    const failed = await list(boss, { status: 'FAILED' });
    expect(failed.body.items).toHaveLength(1);
    expect(failed.body.items[0].error).toBe(
      'The mail server refused the message.',
    );
    // The failed one was queued at 00:30 on 11 Nov in India, so it is on the 11th, not the 10th.
    const tenth = await list(boss, { from: '2026-11-10', to: '2026-11-10' });
    expect(tenth.body.total).toBe(1);
    expect(tenth.body.items[0].status).toBe('SENT');
    const fromEleventh = await list(boss, { from: '2026-11-11' });
    expect(fromEleventh.body.total).toBe(2);
    const paged = await list(boss, { page: '2', pageSize: '2' });
    expect(paged.body.total).toBe(3);
    expect(paged.body.items).toHaveLength(1);
    const search = await list(boss, { q: recruiter.email });
    expect(search.body.total).toBe(1);
  });

  it('refuses a bad filter', async () => {
    for (const query of [
      { kind: 'NOT_A_KIND' },
      { status: 'LOST' },
      { from: '10-11-2026' },
      { from: '2026-02-31' },
      { from: '2026-11-12', to: '2026-11-11' },
    ] as Record<string, string>[]) {
      expect((await list(boss, query)).status).toBe(400);
    }
  });
});
