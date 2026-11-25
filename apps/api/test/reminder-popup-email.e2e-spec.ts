import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { createNotifications } from './../src/common/create-notifications.js';
import { createVendorNotifications } from './../src/common/create-vendor-notifications.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  acceptedAgreement,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  PASSWORD,
  sessionFor,
  testPasswordHash,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-2343 (D-22343): reminders pop up in the app and are emailed by default. The bell list filters by a list of kinds
// (staff and vendor portal); a popup kind with no agency rule still queues one email to the person (no CC), an Owner
// rule with email off queues none, and Settings shows email on for a popup kind with no rule. Own agency, so its rules
// and emails never meet another file's.
describe('Reminder popup and default email (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  let agencyId: string;
  let boss: TestUser;
  let accounts: TestUser;
  let bossCookie: string;
  let accountsCookie: string;
  const vendorIds: string[] = [];

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const put = (cookie: string, path: string, body: object) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** The app's own client: notices are written the way the services write them. */
  const db = () => app.get(PrismaService);

  const emailsOf = (where: { userId?: string; vendorUserId?: string }) =>
    prisma.notificationEmail.findMany({
      where: { agencyId, ...where },
      select: { kind: true, cc: true, subject: true },
    });

  async function vendorLogin(email: string): Promise<string> {
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (login.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({ data: { name: `Deepa Popups ${run}` } })
    ).id;
    boss = await createDeepa('BOSS', null, { agencyId });
    accounts = await createDeepa('ACCOUNTS', boss.id, { agencyId });
    bossCookie = await sessionFor(boss);
    accountsCookie = await sessionFor(accounts);
  });

  afterAll(async () => {
    await prisma.notificationEmail.deleteMany({ where: { agencyId } });
    await prisma.notificationEventSetting.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    const ofVendor = { vendorId: { in: vendorIds } };
    await prisma.vendorNotification.deleteMany({ where: ofVendor });
    await prisma.vendorAgreementAcceptance.deleteMany({ where: ofVendor });
    await prisma.vendorUser.deleteMany({
      where: { ...ofVendor, isMain: false },
    });
    await prisma.vendorUser.deleteMany({ where: ofVendor });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  it('lists only the asked kinds, unread, and refuses a kind not in the list (400)', async () => {
    const person = await createDeepa('RECRUITER', boss.id, { agencyId });
    const cookie = await sessionFor(person);
    await prisma.notification.createMany({
      data: [
        { userId: person.id, kind: 'INTERVIEW_REMINDER', message: 'r1' },
        {
          userId: person.id,
          kind: 'JOINING_HANDOFF',
          message: 'r2',
          readAt: new Date(),
        },
        { userId: person.id, kind: 'JOINING_HANDOFF', message: 'r3' },
        { userId: person.id, kind: 'TASK_ASSIGNED', message: 't1' },
      ],
    });
    const repeat = await get(
      cookie,
      '/notifications?unread=true&kinds=INTERVIEW_REMINDER&kinds=JOINING_HANDOFF',
    ).expect(200);
    expect(
      (repeat.body.items as { message: string }[]).map((n) => n.message).sort(),
    ).toEqual(['r1', 'r3']);
    expect(repeat.body.total).toBe(2);
    const csv = await get(
      cookie,
      '/notifications?kinds=JOINING_HANDOFF,TASK_ASSIGNED',
    ).expect(200);
    expect(csv.body.total).toBe(3);
    const bad = await get(cookie, '/notifications?kinds=NOT_A_KIND').expect(
      400,
    );
    expect(bad.body.message).toContain(
      'Choose notification kinds from the list.',
    );
  });

  it('queues one email to the person, no CC, for a popup kind with no rule; none for another kind or a repeat', async () => {
    const row = {
      userId: accounts.id,
      kind: 'INCENTIVE_DUE' as const,
      documentKey: `popup-${run}-due`,
      message: 'An incentive of ₹5,000 is due on 30 Nov.',
    };
    await db().$transaction((tx) =>
      createNotifications(
        tx,
        [
          row,
          {
            userId: accounts.id,
            kind: 'TASK_ASSIGNED',
            message: 'A task for you.',
          },
        ],
        { skipDuplicates: true },
      ),
    );
    expect(await emailsOf({ userId: accounts.id })).toEqual([
      { kind: 'INCENTIVE_DUE', cc: [], subject: 'Incentive due' },
    ]);
    // The same event again is skipped as a duplicate, so it queues no second email.
    const written = await db().$transaction((tx) =>
      createNotifications(tx, [row], { skipDuplicates: true }),
    );
    expect(written).toBe(0);
    expect(await emailsOf({ userId: accounts.id })).toHaveLength(1);
  });

  it('shows email on for a popup kind with no rule, and an Owner rule with email off wins', async () => {
    const before = await get(bossCookie, '/notification-events').expect(200);
    const emailOf =
      (body: { items: { kind: string; email: boolean }[] }) => (kind: string) =>
        body.items.find((i) => i.kind === kind)?.email;
    expect(emailOf(before.body)('INCENTIVE_OVERDUE')).toBe(true);
    expect(emailOf(before.body)('VENDOR_PORTAL_PAYOUT_DUE')).toBe(true);
    expect(emailOf(before.body)('TASK_ASSIGNED')).toBe(false);

    await put(bossCookie, '/notification-events/INCENTIVE_OVERDUE', {
      inApp: true,
      email: false,
      recipientRoles: [],
      recipientUserIds: [],
      ccEmails: [],
      reminderAfterHours: null,
    }).expect(200);
    const after = await get(bossCookie, '/notification-events').expect(200);
    expect(emailOf(after.body)('INCENTIVE_OVERDUE')).toBe(false);

    await db().$transaction((tx) =>
      createNotifications(tx, [
        {
          userId: accounts.id,
          kind: 'INCENTIVE_OVERDUE',
          documentKey: `popup-${run}-overdue`,
          message: 'An incentive is overdue.',
        },
      ]),
    );
    const kinds = (await emailsOf({ userId: accounts.id })).map((e) => e.kind);
    expect(kinds).not.toContain('INCENTIVE_OVERDUE');
    // The notice itself is still in the bell, so the popup shows it.
    const popup = await get(
      accountsCookie,
      '/notifications?unread=true&kinds=INCENTIVE_OVERDUE',
    ).expect(200);
    expect(popup.body.total).toBe(1);
  });

  it('vendor twin: emails the main login by default, filters the portal list by kind, and a seat stays 403', async () => {
    const passwordHash = await testPasswordHash();
    const email = `deepa.popup.${randomUUID()}@agency.test`;
    const seatEmail = `deepa.popup.seat.${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} Vendor`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: boss.id,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        logins: {
          create: { email, passwordHash, isMain: true, createdById: boss.id },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorIds.push(vendor.id);
    await prisma.vendorUser.create({
      data: {
        vendorId: vendor.id,
        email: seatEmail,
        passwordHash,
        isMain: false,
        name: 'Deepa Seat',
        createdByVendorUserId: vendor.logins[0].id,
      },
    });

    await db().$transaction((tx) =>
      createVendorNotifications(tx, [
        {
          vendorId: vendor.id,
          kind: 'VENDOR_PORTAL_PAYOUT_DUE',
          documentKey: `popup-${run}-vendor-due`,
          message: 'A payout of ₹10,000 is due today.',
        },
        {
          vendorId: vendor.id,
          kind: 'VENDOR_APPROVED',
          documentKey: `popup-${run}-vendor-approved`,
          message: 'Your registration was approved.',
        },
      ]),
    );
    expect(await emailsOf({ vendorUserId: vendor.logins[0].id })).toEqual([
      {
        kind: 'VENDOR_PORTAL_PAYOUT_DUE',
        cc: [],
        subject: 'Vendor payout reminder',
      },
    ]);

    const cookie = await vendorLogin(email);
    const list = await get(
      cookie,
      '/vendor-portal/notifications?unread=true&kinds=VENDOR_CANDIDATE_JOINED,VENDOR_PORTAL_PAYOUT_DUE,VENDOR_PORTAL_PAYOUT_PAID',
    ).expect(200);
    expect((list.body.items as { kind: string }[]).map((n) => n.kind)).toEqual([
      'VENDOR_PORTAL_PAYOUT_DUE',
    ]);
    expect((await get(cookie, '/vendor-portal/notifications')).body.total).toBe(
      2,
    );
    await get(cookie, '/vendor-portal/notifications?unread=false').expect(400);
    await get(cookie, '/vendor-portal/notifications?kinds=NOPE').expect(400);
    const seat = await vendorLogin(seatEmail);
    await get(seat, '/vendor-portal/notifications').expect(403);
  });
});
