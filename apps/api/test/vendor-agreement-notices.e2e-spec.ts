import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { NotificationEmailRunner } from './../src/notification-events/notification-email-runner.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  agreementPublishedMessage,
  notifyAgreementPublished,
} from './../src/vendors/vendor-agreement-notices.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  PASSWORD,
  sessionFor,
  testPasswordHash,
  userIds,
} from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'alerts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'Deepa Staffing <alerts@example.test>',
};
const KIND = 'VENDOR_AGREEMENT_PUBLISHED' as const;
const DESK = 'vendor-desk@example.test';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-2201 (D-22201): when a platform admin publishes a new vendor agreement version, every active vendor of every agency
// gets one portal notice, and its email follows its own agency's rule for the kind (D-2148); the recipients that rule
// names get one copy (with the rule's CC); no other staff are told. Serial (vitest.config.e2e.ts): publishing changes the
// version in force and tells every vendor in the database, so it runs alone, and its versions are removed afterwards.
describe('Vendor agreement new version notice (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: NotificationEmailRunner;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  const agencyIds: string[] = [];
  const vendorIds: string[] = [];
  let startVersion: number;
  let adminCookie: string;
  let bossA: TestUser;
  let accountsA: TestUser;
  let bossB: TestUser;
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

  /** A vendor of an agency with a main login; `state` makes it archived or on hold. */
  async function vendor(
    agencyId: string,
    owner: TestUser,
    label: string,
    state: 'ACTIVE' | 'ARCHIVED' | 'ON_HOLD' = 'ACTIVE',
  ) {
    const email = `deepa.agreement.${randomUUID()}@agency.test`;
    const v = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: owner.id,
        status: state === 'ON_HOLD' ? 'ON_HOLD' : 'ACTIVE',
        archivedAt: state === 'ARCHIVED' ? new Date() : null,
        logins: {
          create: {
            email,
            passwordHash: await testPasswordHash(),
            isMain: true,
            createdById: owner.id,
          },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorIds.push(v.id);
    return { id: v.id, email, loginId: v.logins[0].id };
  }

  const noticesOf = (vendorId: string) =>
    prisma.vendorNotification.findMany({
      where: { vendorId, kind: KIND },
      select: { documentKey: true, message: true, hidden: true },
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
    for (const name of ['A', 'B']) {
      agencyIds.push(
        (
          await prisma.agency.create({
            data: { name: `Deepa Agreement ${name} ${run}` },
          })
        ).id,
      );
    }
    adminCookie = await sessionFor(
      await createDeepa('BOSS', null, { platformAdmin: true }),
    );
    bossA = await createDeepa('BOSS', null, { agencyId: agencyIds[0] });
    accountsA = await createDeepa('ACCOUNTS', bossA.id, {
      agencyId: agencyIds[0],
    });
    bossB = await createDeepa('BOSS', null, { agencyId: agencyIds[1] });
    // Agency A's Owner switches email on and names Accounts and a desk address as recipients; agency B has no rule.
    await prisma.notificationEventSetting.create({
      data: {
        agencyId: agencyIds[0],
        kind: KIND,
        email: true,
        recipientRoles: ['ACCOUNTS'],
        recipientUserIds: [],
        ccEmails: [DESK],
      },
    });
    startVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? 1;
  });

  afterAll(async () => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    const mine = Array.from(
      { length: 3 },
      (_, i) => `vendor-agreement:${startVersion + 1 + i}`,
    );
    // This file's publishes told every vendor in the database: remove those notices and their emails.
    await prisma.vendorNotification.deleteMany({
      where: { kind: KIND, documentKey: { in: mine } },
    });
    await prisma.notificationEmail.deleteMany({ where: { kind: KIND } });
    await prisma.notificationEmail.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.notificationEventSetting.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.vendorAgreementTerm.deleteMany({
      where: { version: { gt: startVersion } },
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
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('a new version gives each active vendor one portal notice and the email by its agency rule; recipients get one copy', async () => {
    const a1 = await vendor(agencyIds[0], bossA, 'a1');
    const a2 = await vendor(agencyIds[0], bossA, 'a2');
    const archived = await vendor(agencyIds[0], bossA, 'gone', 'ARCHIVED');
    const onHold = await vendor(agencyIds[0], bossA, 'hold', 'ON_HOLD');
    const b1 = await vendor(agencyIds[1], bossB, 'b1');

    // Only a platform admin publishes; an agency Owner's try tells nobody.
    await http()
      .post('/api/v1/vendor-agreement-terms')
      .set('Cookie', await sessionFor(bossA))
      .set('X-Requested-With', 'fetch')
      .send({ body: `Deepa agreement ${run}` })
      .expect(403);
    expect(await noticesOf(a1.id)).toEqual([]);

    const made = await http()
      .post('/api/v1/vendor-agreement-terms')
      .set('Cookie', adminCookie)
      .set('X-Requested-With', 'fetch')
      .send({ body: `Deepa agreement ${run}` })
      .expect(201);
    const version = made.body.version as number;
    expect(version).toBe(startVersion + 1);
    const expected = {
      documentKey: `vendor-agreement:${version}`,
      message: agreementPublishedMessage(version),
      hidden: false,
    };
    for (const v of [a1, a2, b1]) {
      expect(await noticesOf(v.id)).toEqual([expected]);
    }
    for (const v of [archived, onHold]) {
      expect(await noticesOf(v.id)).toEqual([]);
    }

    // The vendor reads it in its portal.
    const listed = await http()
      .get('/api/v1/vendor-portal/notifications')
      .set('Cookie', await vendorLogin(a1.email))
      .expect(200);
    expect(listed.body).toMatchObject({
      total: 1,
      items: [{ kind: KIND, message: expected.message }],
    });

    // Agency A's rule: an email to each active vendor's main login with no CC, and one copy to Accounts with the CC.
    // Agency B has no rule: in-app only, no email. Neither Owner is told.
    const mails = await prisma.notificationEmail.findMany({
      where: { kind: KIND, agencyId: { in: agencyIds } },
      select: { agencyId: true, userId: true, vendorUserId: true, cc: true },
    });
    expect(mails).toHaveLength(3);
    expect(mails).toEqual(
      expect.arrayContaining([
        {
          agencyId: agencyIds[0],
          userId: null,
          vendorUserId: a1.loginId,
          cc: [],
        },
        {
          agencyId: agencyIds[0],
          userId: null,
          vendorUserId: a2.loginId,
          cc: [],
        },
        {
          agencyId: agencyIds[0],
          userId: accountsA.id,
          vendorUserId: null,
          cc: [DESK],
        },
      ]),
    );
    const staff = await prisma.notification.findMany({
      where: { kind: KIND, userId: { in: userIds } },
      select: { userId: true, message: true },
    });
    expect(staff).toEqual([
      {
        userId: accountsA.id,
        message: `Copy of a notice to your agency's vendors: ${expected.message}`,
      },
    ]);
    expect(
      staff.some((n) => n.userId === bossA.id || n.userId === bossB.id),
    ).toBe(false);

    sent.length = 0;
    await runner.tick();
    const toVendor = sent.find((m) => JSON.stringify(m.to).includes(a1.email));
    expect(toVendor?.subject).toBe('New vendor agreement version');
    expect(JSON.stringify(toVendor?.cc ?? [])).not.toContain(DESK);
    expect(String(toVendor?.text)).toContain('/vendor');
    expect(sent.some((m) => JSON.stringify(m.to).includes(b1.email))).toBe(
      false,
    );

    // Running the notice again for the same version tells nobody twice.
    await prisma.$transaction((tx) => notifyAgreementPublished(tx, version));
    for (const v of [a1, a2, b1]) {
      expect(await noticesOf(v.id)).toHaveLength(1);
    }
    expect(
      await prisma.notificationEmail.count({
        where: { kind: KIND, agencyId: { in: agencyIds } },
      }),
    ).toBe(3);
    expect(
      await prisma.notification.count({
        where: { kind: KIND, userId: { in: userIds } },
      }),
    ).toBe(1);
  });

  it('the next version tells each vendor again, once', async () => {
    const v = await vendor(agencyIds[1], bossB, 'next');
    const made = await http()
      .post('/api/v1/vendor-agreement-terms')
      .set('Cookie', adminCookie)
      .set('X-Requested-With', 'fetch')
      .send({ body: `Deepa agreement next ${run}` })
      .expect(201);
    expect((await noticesOf(v.id)).map((n) => n.documentKey)).toEqual([
      `vendor-agreement:${made.body.version as number}`,
    ]);
  });
});
