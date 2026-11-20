import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { NotificationEmailRunner } from './../src/notification-events/notification-email-runner.js';
import { ReplacementNoticesService } from './../src/notifications/replacement-notices.service.js';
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

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'alerts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'Deepa Staffing <alerts@example.test>',
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-2153 (D-22153): a correction asked, an approval and a rejection of a vendor's registration tell the vendor (portal
// notice, email to its main login) and its staff (bell, email), each by the agency's delivery rule for the new kinds
// (D-2148); the replacement reminders (FLOW-043) reach the vendor of the dropped candidate too. The file has its own
// agency, so its rules never reach another file's notices.
describe('Vendor notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: NotificationEmailRunner;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let managerCookie: string;
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  let clientId: string | undefined;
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

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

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

  /** A vendor under review with the agreement accepted, a main login and a recruiter seat. */
  async function vendorUnderReview(label: string) {
    const passwordHash = await testPasswordHash();
    const email = `deepa.notice.${randomUUID()}@agency.test`;
    const seatEmail = `deepa.notice.seat.${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: manager.id,
        verificationStatus: 'PENDING_REVIEW',
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        logins: {
          create: {
            email,
            passwordHash,
            isMain: true,
            createdById: manager.id,
          },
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
    return {
      id: vendor.id,
      email,
      loginId: vendor.logins[0].id,
      cookie: await vendorLogin(email),
      seatCookie: await vendorLogin(seatEmail),
    };
  }

  const vendorNotices = (vendorId: string) =>
    prisma.vendorNotification.findMany({
      where: { vendorId },
      select: { kind: true, message: true, hidden: true, documentKey: true },
      orderBy: { createdAt: 'asc' },
    });
  const staffNotices = (
    kind: 'VENDOR_APPROVED' | 'VENDOR_REJECTED' | 'VENDOR_CORRECTION_ASKED',
  ) =>
    prisma.notification.findMany({
      where: { userId: manager.id, kind },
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
    agencyId = (
      await prisma.agency.create({ data: { name: `Deepa Notices ${run}` } })
    ).id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    managerCookie = await sessionFor(manager);
    await prisma.notificationEventSetting.createMany({
      data: [
        {
          agencyId,
          kind: 'VENDOR_APPROVED',
          email: true,
          ccEmails: ['vendor-desk@example.test'],
          recipientRoles: [],
          recipientUserIds: [],
        },
        {
          agencyId,
          kind: 'VENDOR_CORRECTION_ASKED',
          inApp: false,
          email: true,
          recipientRoles: [],
          recipientUserIds: [],
          ccEmails: [],
        },
      ],
    });
  });

  afterAll(async () => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await prisma.notificationEmail.deleteMany({ where: { agencyId } });
    await prisma.notificationEventSetting.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.vendorNotification.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    const joinings = { submission: { candidateId: { in: candidateIds } } };
    await prisma.replacementCase.deleteMany({
      where: { originalJoining: joinings },
    });
    await prisma.joining.deleteMany({ where: joinings });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    if (clientId) {
      await prisma.requirement.deleteMany({ where: { clientId } });
      await prisma.client.deleteMany({ where: { id: clientId } });
    }
    const ofVendor = { vendorId: { in: vendorIds } };
    await prisma.vendorVerificationEvent.deleteMany({ where: ofVendor });
    await prisma.vendorVerificationStep.deleteMany({ where: ofVendor });
    await prisma.vendorDocumentRequestEvent.deleteMany({ where: ofVendor });
    await prisma.vendorDocumentRequest.deleteMany({ where: ofVendor });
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

  it('a correction, an approval and a rejection tell the vendor and its staff, by the rule for each kind', async () => {
    const v = await vendorUnderReview('review');
    const request = await prisma.vendorDocumentRequest.create({
      data: {
        vendorId: v.id,
        kind: 'PAN_CARD',
        label: 'PAN card',
        status: 'SUBMITTED',
        createdById: manager.id,
      },
      select: { id: true },
    });

    // Correction asked: the rule turns in-app off and email on, so both rows are hidden and both emails queued.
    await post(
      managerCookie,
      `/vendors/${v.id}/document-requests/${request.id}/request-correction`,
      { comment: 'The PAN is blurred' },
    ).expect(200);
    expect(await vendorNotices(v.id)).toEqual([
      {
        kind: 'VENDOR_CORRECTION_ASKED',
        message:
          'A correction was asked on PAN card: The PAN is blurred. Upload a corrected file under Document requests.',
        hidden: true,
        documentKey: `vendor-correction:${request.id}:0`,
      },
    ]);
    expect(await staffNotices('VENDOR_CORRECTION_ASKED')).toEqual([
      {
        message: `A correction was asked of Deepa ${run} review (VEN-${String(
          (
            await prisma.vendor.findUniqueOrThrow({
              where: { id: v.id },
              select: { code: true },
            })
          ).code,
        ).padStart(4, '0')}) on PAN card.`,
        hidden: true,
      },
    ]);
    const correctionMails = await prisma.notificationEmail.findMany({
      where: { agencyId, kind: 'VENDOR_CORRECTION_ASKED' },
      select: { userId: true, vendorUserId: true, status: true },
    });
    expect(correctionMails).toHaveLength(2);
    expect(correctionMails).toEqual(
      expect.arrayContaining([
        { userId: null, vendorUserId: v.loginId, status: 'PENDING' },
        { userId: manager.id, vendorUserId: null, status: 'PENDING' },
      ]),
    );
    // A hidden notice is not listed in the portal.
    const none = await get(v.cookie, '/vendor-portal/notifications').expect(
      200,
    );
    expect(none.body.total).toBe(0);

    // Approval: in-app and email on, with a CC.
    await post(
      managerCookie,
      `/vendors/${v.id}/document-requests/${request.id}/cancel`,
    ).expect(200);
    await prisma.vendorVerificationStep.createMany({
      data: (['IDENTITY', 'TAX', 'BANK'] as const).map((step) => ({
        vendorId: v.id,
        step,
        status: 'VERIFIED' as const,
        decidedById: manager.id,
        decidedAt: new Date(),
      })),
    });
    await post(managerCookie, `/vendors/${v.id}/verification/approve`).expect(
      200,
    );
    const listed = await get(v.cookie, '/vendor-portal/notifications').expect(
      200,
    );
    expect(listed.body).toMatchObject({
      total: 1,
      items: [
        {
          kind: 'VENDOR_APPROVED',
          label: 'Vendor approved',
          message:
            'Your registration was approved. You can now see the jobs shared with you and put candidates forward.',
        },
      ],
    });
    expect(await staffNotices('VENDOR_APPROVED')).toHaveLength(1);

    sent.length = 0;
    await runner.tick();
    const toVendor = sent.find(
      (m) =>
        JSON.stringify(m.to).includes(v.email) &&
        m.subject === 'Vendor approved',
    );
    expect(toVendor).toBeDefined();
    // The rule's CC is internal: it rides on the staff email, never on the vendor's (D-041).
    expect(JSON.stringify(toVendor?.cc ?? [])).not.toContain(
      'vendor-desk@example.test',
    );
    const toStaff = sent.find(
      (m) =>
        !JSON.stringify(m.to).includes(v.email) &&
        m.subject === 'Vendor approved',
    );
    expect(JSON.stringify(toStaff?.cc)).toContain('vendor-desk@example.test');
    expect(String(toVendor?.text)).toContain('/vendor');
    const vendorMails = await prisma.notificationEmail.findMany({
      where: { vendorUserId: v.loginId },
      select: { kind: true, status: true },
    });
    expect(vendorMails.every((m) => m.status === 'SENT')).toBe(true);

    // A seat never reads them, a staff session is not a vendor one, and a notice is read once.
    await get(v.seatCookie, '/vendor-portal/notifications').expect(403);
    await get(managerCookie, '/vendor-portal/notifications').expect(401);
    await post(
      v.cookie,
      `/vendor-portal/notifications/${randomUUID()}/read`,
    ).expect(404);
    await post(
      v.cookie,
      `/vendor-portal/notifications/${listed.body.items[0].id}/read`,
    ).expect(204);
    const read = await get(v.cookie, '/vendor-portal/notifications').expect(
      200,
    );
    expect(read.body.total).toBe(0);

    // Reopened and rejected: no rule for the kind, so in-app only and no email.
    await post(managerCookie, `/vendors/${v.id}/verification/reopen`, {
      reason: 'Bank changed.',
    }).expect(200);
    await post(managerCookie, `/vendors/${v.id}/verification/reject`, {
      reason: 'Wrong bank details',
    }).expect(200);
    const rejected = await get(v.cookie, '/vendor-portal/notifications').expect(
      200,
    );
    expect(rejected.body.items).toEqual([
      expect.objectContaining({
        kind: 'VENDOR_REJECTED',
        message: 'Your registration was rejected: Wrong bank details.',
      }),
    ]);
    expect(await staffNotices('VENDOR_REJECTED')).toEqual([
      expect.objectContaining({ hidden: false }),
    ]);
    expect(
      await prisma.notificationEmail.count({
        where: { agencyId, kind: 'VENDOR_REJECTED' },
      }),
    ).toBe(0);
  });

  it('the replacement reminders reach the vendor of the dropped candidate once per level', async () => {
    const v = await vendorUnderReview('replacement');
    const other = await vendorUnderReview('other');
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Telecaller ${run}`,
        createdById: manager.id,
        publishedToVendors: true,
        publishedAt: new Date(),
      },
      select: { id: true },
    });
    // Published, but held back from this vendor (D-361): the portal never shows it the job, so neither does the reminder.
    await prisma.vendorVisibilityOverride.create({
      data: {
        requirementId: requirement.id,
        vendorId: v.id,
        mode: 'HOLD',
        reason: 'Held for the e2e',
        createdById: manager.id,
      },
    });
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} Candidate`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId: v.id,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: manager.id,
        stage: 'DROPPED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate('2026-01-05'),
        createdById: manager.id,
      },
      select: { id: true },
    });
    const now = new Date();
    const replacementCase = await prisma.replacementCase.create({
      data: {
        originalJoiningId: joining.id,
        deadlineOn: toDbDate(addDays(indiaDay(now), 1)),
        openedById: manager.id,
      },
      select: { id: true },
    });

    // The staff rule for the same event emails staff only: it never reaches the vendor (D-22153).
    await prisma.notificationEventSetting.create({
      data: {
        agencyId,
        kind: 'REPLACEMENT_DEADLINE',
        email: true,
        recipientRoles: [],
        recipientUserIds: [],
        ccEmails: [],
      },
    });
    const service = app.get(ReplacementNoticesService);
    expect(await service.raiseVendors(now, [v.id, other.id])).toBe(1);
    expect(
      await prisma.notificationEmail.count({
        where: { vendorUserId: v.loginId },
      }),
    ).toBe(0);
    expect(await service.raiseVendors(now, [v.id, other.id])).toBe(0);
    expect(await vendorNotices(v.id)).toEqual([
      {
        kind: 'VENDOR_REPLACEMENT_DEADLINE',
        message: `A replacement for Deepa ${run} Candidate, who left a placement, is due in 1 day.`,
        hidden: false,
        documentKey: `replacement:${replacementCase.id}:1`,
      },
    ]);
    // Never the client or the job, and nothing for a vendor whose candidate it is not.
    const listed = await get(v.cookie, '/vendor-portal/notifications').expect(
      200,
    );
    expect(JSON.stringify(listed.body)).not.toContain('Textiles');
    expect(JSON.stringify(listed.body)).not.toContain('Telecaller');
    expect(await vendorNotices(other.id)).toEqual([]);

    // T-2200 (D-22200): once the job is assigned to the vendor (shown despite the hold), the next level names its title,
    // never the client.
    await prisma.vendorRequirement.create({
      data: {
        vendorId: v.id,
        requirementId: requirement.id,
        assignedById: manager.id,
      },
    });
    await prisma.replacementCase.update({
      where: { id: replacementCase.id },
      data: { deadlineOn: toDbDate(indiaDay(now)) },
    });
    expect(await service.raiseVendors(now, [v.id, other.id])).toBe(1);
    const named = await vendorNotices(v.id);
    expect(named[1]).toMatchObject({
      documentKey: `replacement:${replacementCase.id}:0`,
      message: `A replacement for Deepa ${run} Candidate, who left the Telecaller ${run} placement, is due today or overdue.`,
    });
    expect(named[1]?.message).not.toContain('Textiles');
    await prisma.vendorRequirement.deleteMany({
      where: { requirementId: requirement.id },
    });
    await prisma.vendorVisibilityOverride.deleteMany({
      where: { requirementId: requirement.id },
    });
  });

  it('an unread vendor notice gets the reminder email under its rule, once, to the main login with no CC', async () => {
    const v = await vendorUnderReview('reminder');
    const rule = await prisma.notificationEventSetting.create({
      data: {
        agencyId,
        kind: 'VENDOR_REPLACEMENT_DEADLINE',
        email: true,
        reminderAfterHours: 2,
        recipientRoles: [],
        recipientUserIds: [],
        ccEmails: ['vendor-desk@example.test'],
      },
      select: { updatedAt: true },
    });
    const created = new Date(rule.updatedAt.getTime() + 1000);
    const unread = await prisma.vendorNotification.create({
      data: {
        vendorId: v.id,
        kind: 'VENDOR_REPLACEMENT_DEADLINE',
        documentKey: `reminder-unread:${run}`,
        message:
          'A replacement for Deepa, who left a placement, is due in 1 day.',
        createdAt: created,
      },
      select: { id: true },
    });
    await prisma.vendorNotification.create({
      data: {
        vendorId: v.id,
        kind: 'VENDOR_REPLACEMENT_DEADLINE',
        documentKey: `reminder-read:${run}`,
        message:
          'A replacement for Deepa, who left a placement, is due today or overdue.',
        createdAt: created,
        readAt: created,
      },
    });
    const reminders = () =>
      prisma.notificationEmail.findMany({
        where: { vendorUserId: v.loginId, reminder: true },
        select: { notificationId: true, subject: true, status: true },
      });

    // Not yet past the rule's hours: nothing.
    await runner.tick(new Date(created.getTime() + 60 * 60_000));
    expect(await reminders()).toEqual([]);

    sent.length = 0;
    const later = new Date(created.getTime() + 3 * 60 * 60_000);
    await runner.tick(later);
    await runner.tick(later);
    expect(await reminders()).toEqual([
      {
        notificationId: unread.id,
        subject: 'Reminder: Vendor replacement reminder',
        status: 'SENT',
      },
    ]);
    const mail = sent.find(
      (m) =>
        JSON.stringify(m.to).includes(v.email) &&
        String(m.subject).startsWith('Reminder:'),
    );
    expect(String(mail?.text)).toContain('/vendor');
    expect(JSON.stringify(mail?.cc ?? [])).not.toContain(
      'vendor-desk@example.test',
    );
  });
});
