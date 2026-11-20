import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { HIDDEN_AMOUNT, ROLES, type NotificationKind } from '@fa/shared';
import {
  copyMessage,
  createNotifications,
} from './../src/common/create-notifications.js';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { NotificationEmailRunner } from './../src/notification-events/notification-email-runner.js';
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

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'alerts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'Deepa Staffing <alerts@example.test>',
};

// T-2148 (D-2148): the agency Owner sets, per notification kind, in-app and email switches, extra recipients, CC and
// an unread reminder. Extra recipients outside finance roles read the notice without amounts, a CC'd email never
// shows them, and with SMTP off the email is skipped while the bell still works. The file has its own agency, so its
// rules never reach notices of files running beside it.
describe('Notification event rules (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: NotificationEmailRunner;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let outsiderId: string;
  const sent: Record<string, unknown>[] = [];
  const savedEnv = new Map<string, string | undefined>();

  const factory: MailTransportFactory = (): Transporter => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  const get = async (user: TestUser) =>
    request(app.getHttpServer())
      .get('/api/v1/notification-events')
      .set('Cookie', await sessionFor(user));

  const put = async (user: TestUser, kind: string, body: object) =>
    request(app.getHttpServer())
      .put(`/api/v1/notification-events/${kind}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'e2e')
      .send(body);

  const rule = (over: object = {}) => ({
    inApp: true,
    email: false,
    recipientRoles: [],
    recipientUserIds: [],
    ccEmails: [],
    reminderAfterHours: null,
    ...over,
  });

  const bell = (userId: string, kind: NotificationKind) =>
    prisma.notification.findMany({
      where: { userId, kind },
      select: { message: true, hidden: true },
    });

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    runner = app.get(NotificationEmailRunner);
    await useOwnAgency();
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
  });

  afterAll(async () => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await prisma.notificationEmail.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.notificationEventSetting.deleteMany({
      where: { updatedById: { in: userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { agencyId: boss.agencyId } });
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

  it('only the Owner reads or changes the rules', async () => {
    for (const user of [manager, accounts, tl, recruiter]) {
      expect((await get(user)).status).toBe(403);
      expect((await put(user, 'TASK_ASSIGNED', rule())).status).toBe(403);
    }
    const res = await get(boss);
    expect(res.status).toBe(200);
    expect(res.body.emailSetUp).toBe(true);
    const task = res.body.items.find(
      (i: { kind: string }) => i.kind === 'TASK_ASSIGNED',
    );
    expect(task).toMatchObject({
      inApp: true,
      email: false,
      recipients: [],
      reminderAfterHours: null,
      platformEnabled: true,
    });
  });

  it('refuses a rule that cannot hold', async () => {
    // A required kind keeps its bell notice.
    expect(
      (await put(boss, 'EXPENSE_ASKED', rule({ inApp: false, email: true })))
        .status,
    ).toBe(400);
    // A reminder needs email and in-app.
    expect(
      (await put(boss, 'TASK_ASSIGNED', rule({ reminderAfterHours: 2 })))
        .status,
    ).toBe(400);
    // A person of another agency is not a recipient.
    expect(
      (
        await put(
          boss,
          'TASK_ASSIGNED',
          rule({ recipientUserIds: [outsiderId] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await put(boss, 'TASK_ASSIGNED', rule({ ccEmails: ['not-an-address'] })))
        .status,
    ).toBe(400);
    expect(
      (await put(boss, 'TASK_ASSIGNED', rule({ reminderAfterHours: 500 })))
        .status,
    ).toBe(400);
    expect((await put(boss, 'NOPE', rule())).status).toBe(400);
  });

  it('copies to extra recipients, hides amounts outside finance and emails with CC', async () => {
    const res = await put(
      boss,
      'EXPENSE_ASKED',
      rule({
        email: true,
        recipientRoles: ['TL'],
        recipientUserIds: [accounts.id],
        ccEmails: [' Finance@Example.test '],
      }),
    );
    expect(res.status).toBe(200);
    expect(res.body.ccEmails).toEqual(['finance@example.test']);
    expect(res.body.recipients).toEqual([
      { id: accounts.id, name: 'Deepa', role: 'ACCOUNTS' },
    ]);

    const message = 'Deepa logged an expense for your approval: Taxi, ₹1,200.';
    const written = await createNotifications(prisma, [
      { userId: manager.id, kind: 'EXPENSE_ASKED', message },
    ]);
    expect(written).toBe(3);
    expect(await bell(manager.id, 'EXPENSE_ASKED')).toEqual([
      { message, hidden: false },
    ]);
    expect(await bell(accounts.id, 'EXPENSE_ASKED')).toEqual([
      { message: copyMessage('Deepa', message), hidden: false },
    ]);
    expect(await bell(tl.id, 'EXPENSE_ASKED')).toEqual([
      {
        message: copyMessage(
          'Deepa',
          `Deepa logged an expense for your approval: Taxi, ${HIDDEN_AMOUNT}.`,
        ),
        hidden: false,
      },
    ]);
    // The Recruiter is not a recipient of the rule.
    expect(await bell(recruiter.id, 'EXPENSE_ASKED')).toEqual([]);

    sent.length = 0;
    await runner.tick();
    const emails = await prisma.notificationEmail.findMany({
      where: { userId: { in: [manager.id, accounts.id, tl.id] } },
      select: { status: true, sentAt: true },
    });
    expect(emails).toHaveLength(3);
    expect(emails.every((e) => e.status === 'SENT' && e.sentAt)).toBe(true);
    const toManager = sent.find(
      (m) =>
        JSON.stringify(m.to).includes(manager.email) &&
        m.subject === 'Expense asked',
    );
    expect(toManager).toBeDefined();
    expect(JSON.stringify(toManager?.cc)).toContain('finance@example.test');
    // A CC'd mail never carries the amount, even to the Owner's Manager.
    expect(String(toManager?.text)).toContain(HIDDEN_AMOUNT);
    expect(String(toManager?.text)).not.toContain('1,200');
    expect(String(toManager?.text)).toContain(
      'http://localhost/expenses?status=PENDING',
    );
  });

  it('copies a finance or pay notice only to Owners and Accounts', async () => {
    // The rule cannot name another role or person (NEW-012).
    expect(
      (
        await put(
          boss,
          'PAYSLIP_READY',
          rule({ recipientRoles: ['RECRUITER'] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await put(
          boss,
          'PAYSLIP_READY',
          rule({ recipientUserIds: [recruiter.id] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await put(boss, 'PAYSLIP_READY', rule({ recipientRoles: ['ACCOUNTS'] })))
        .status,
    ).toBe(200);
    // A rule stored with a Recruiter on it (saved before, or a person whose role changed) still copies to nobody else.
    await prisma.notificationEventSetting.update({
      where: {
        agencyId_kind: { agencyId: boss.agencyId, kind: 'PAYSLIP_READY' },
      },
      data: { recipientRoles: ['ACCOUNTS', 'RECRUITER', 'TL'] },
    });
    const message = 'Your payslip for October 2026 is ready: ₹45,000.';
    await createNotifications(prisma, [
      { userId: manager.id, kind: 'PAYSLIP_READY', message },
    ]);
    expect(await bell(recruiter.id, 'PAYSLIP_READY')).toEqual([]);
    expect(await bell(tl.id, 'PAYSLIP_READY')).toEqual([]);
    expect(await bell(accounts.id, 'PAYSLIP_READY')).toEqual([
      { message: copyMessage('Deepa', message), hidden: false },
    ]);
  });

  it("shows a Manager the amounts of a copy about their own client, never about another Manager's (T-2168a)", async () => {
    const other = await createDeepa('MANAGER', boss.id);
    const clientOf = async (managerId: string) =>
      (
        await prisma.client.create({
          data: {
            agencyId: boss.agencyId,
            name: 'Deepa Looms',
            managerId,
            createdById: boss.id,
          },
          select: { id: true },
        })
      ).id;
    const mine = await clientOf(manager.id);
    const theirs = await clientOf(other.id);

    // A pay notice still never goes to a Manager; a client finance notice may.
    expect(
      (await put(boss, 'PAYSLIP_READY', rule({ recipientRoles: ['MANAGER'] })))
        .status,
    ).toBe(400);
    // A client billing notice whose writer does not name the client yet would reach no Manager (T-2168aa).
    expect(
      (
        await put(
          boss,
          'WRITE_OFF_ASKED',
          rule({ recipientRoles: ['MANAGER'] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await put(
          boss,
          'FEE_REVISION_ASKED',
          rule({ recipientRoles: ['MANAGER'] }),
        )
      ).status,
    ).toBe(200);
    const asked = (clientId: string) => ({
      userId: boss.id,
      kind: 'FEE_REVISION_ASKED' as const,
      clientId,
      message: `Deepa asked to change the fee to ₹60,000 (${clientId}).`,
    });
    await createNotifications(prisma, [asked(mine)]);
    await createNotifications(prisma, [asked(theirs)]);
    expect(await bell(manager.id, 'FEE_REVISION_ASKED')).toEqual([
      { message: copyMessage('Deepa', asked(mine).message), hidden: false },
    ]);
    expect(await bell(other.id, 'FEE_REVISION_ASKED')).toEqual([
      { message: copyMessage('Deepa', asked(theirs).message), hidden: false },
    ]);

    // Any other kind about a client reaches every Manager on the rule, with the amount only for the client's own.
    expect(
      (await put(boss, 'CLIENT_COVER', rule({ recipientRoles: ['MANAGER'] })))
        .status,
    ).toBe(200);
    const cover = {
      userId: boss.id,
      kind: 'CLIENT_COVER' as const,
      clientId: mine,
      documentKey: `client-cover:${randomUUID()}:started`,
      message: 'Deepa covers a client billed ₹10,000 a month.',
    };
    await createNotifications(prisma, [cover]);
    expect(await bell(manager.id, 'CLIENT_COVER')).toEqual([
      { message: copyMessage('Deepa', cover.message), hidden: false },
    ]);
    expect(await bell(other.id, 'CLIENT_COVER')).toEqual([
      {
        message: copyMessage(
          'Deepa',
          `Deepa covers a client billed ${HIDDEN_AMOUNT} a month.`,
        ),
        hidden: false,
      },
    ]);
    await prisma.notification.deleteMany({
      where: { kind: 'CLIENT_COVER', userId: { in: userIds } },
    });
  });

  it('tells each party of a cover once and an extra recipient one copy', async () => {
    expect(
      (await put(boss, 'CLIENT_COVER', rule({ recipientRoles: ['RECRUITER'] })))
        .status,
    ).toBe(200);
    const other = await createDeepa('RECRUITER', tl.id);
    const third = await createDeepa('RECRUITER', tl.id);
    const moment = {
      kind: 'CLIENT_COVER' as const,
      documentKey: `client-cover:${randomUUID()}:started`,
    };
    await createNotifications(
      prisma,
      [
        { ...moment, userId: recruiter.id, message: 'You cover Deepa.' },
        { ...moment, userId: other.id, message: 'Deepa covers for you.' },
      ],
      { skipDuplicates: true },
    );
    expect(await bell(recruiter.id, 'CLIENT_COVER')).toEqual([
      { message: 'You cover Deepa.', hidden: false },
    ]);
    expect(await bell(other.id, 'CLIENT_COVER')).toEqual([
      { message: 'Deepa covers for you.', hidden: false },
    ]);
    expect(await bell(third.id, 'CLIENT_COVER')).toEqual([
      { message: copyMessage('Deepa', 'You cover Deepa.'), hidden: false },
    ]);
  });

  it('in-app off still emails, and the bell never shows the hidden row', async () => {
    expect(
      (await put(boss, 'TASK_ASSIGNED', rule({ inApp: false, email: true })))
        .status,
    ).toBe(200);
    await createNotifications(prisma, [
      { userId: recruiter.id, kind: 'TASK_ASSIGNED', message: 'Call Deepa.' },
    ]);
    expect(await bell(recruiter.id, 'TASK_ASSIGNED')).toEqual([
      { message: 'Call Deepa.', hidden: true },
    ]);
    const list = await request(app.getHttpServer())
      .get('/api/v1/notifications?kind=TASK_ASSIGNED')
      .set('Cookie', await sessionFor(recruiter));
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(0);

    // Both off: nothing is written at all.
    expect(
      (await put(boss, 'TASK_ASSIGNED', rule({ inApp: false }))).status,
    ).toBe(200);
    await expect(
      createNotifications(prisma, [
        { userId: tl.id, kind: 'TASK_ASSIGNED', message: 'Call Deepa.' },
      ]),
    ).resolves.toBe(0);
  });

  it('with SMTP off the email is skipped and the bell still works', async () => {
    expect(
      (await put(boss, 'MEETING_INVITED', rule({ email: true }))).status,
    ).toBe(200);
    process.env.SMTP_HOST = '';
    try {
      expect((await get(boss)).body.emailSetUp).toBe(false);
      await createNotifications(prisma, [
        { userId: tl.id, kind: 'MEETING_INVITED', message: 'Stand-up at 10.' },
      ]);
      sent.length = 0;
      await runner.tick();
      expect(sent).toHaveLength(0);
      const email = await prisma.notificationEmail.findFirstOrThrow({
        where: { userId: tl.id, kind: 'MEETING_INVITED' },
        select: { status: true, error: true },
      });
      expect(email).toEqual({ status: 'SKIPPED', error: MAIL_NOT_SET_UP });
      expect(await bell(tl.id, 'MEETING_INVITED')).toEqual([
        { message: 'Stand-up at 10.', hidden: false },
      ]);
    } finally {
      process.env.SMTP_HOST = MAIL_ENV.SMTP_HOST;
    }
  });

  it('reminds once about a notice still unread after the set hours', async () => {
    expect(
      (
        await put(
          boss,
          'INTERVIEW_REMINDER',
          rule({ email: true, reminderAfterHours: 2 }),
        )
      ).status,
    ).toBe(200);
    await createNotifications(prisma, [
      {
        userId: recruiter.id,
        kind: 'INTERVIEW_REMINDER',
        message: 'Deepa at 3.',
      },
      { userId: tl.id, kind: 'INTERVIEW_REMINDER', message: 'Deepa at 3.' },
    ]);
    await prisma.notification.updateMany({
      where: { userId: tl.id, kind: 'INTERVIEW_REMINDER' },
      data: { readAt: new Date() },
    });
    await runner.tick();
    // Not due yet: only the first emails.
    const reminders = () =>
      prisma.notificationEmail.findMany({
        where: {
          userId: { in: [recruiter.id, tl.id] },
          kind: 'INTERVIEW_REMINDER',
          reminder: true,
        },
        select: { userId: true, subject: true, status: true },
      });
    expect(await reminders()).toEqual([]);
    const later = new Date(Date.now() + 3 * 60 * 60_000);
    await runner.tick(later);
    await runner.tick(later);
    // Only the unread one, once.
    expect(await reminders()).toEqual([
      {
        userId: recruiter.id,
        subject: 'Reminder: Interview reminder',
        status: 'SENT',
      },
    ]);
  });
});
