import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  AGENCY_UNCONFIRMED_KEEP_DAYS,
  PLATFORM_BRANDING_DEFAULT,
} from '@fa/shared';
import { AgencyRegistrationNoticesService } from './../src/agency-registrations/agency-registration-notices.service.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteAgencySubscriptions,
} from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};

const PASSWORD = 'correct-horse-battery';

// T-821 (F-088, D-670): an agency signs up on a public page, confirms its email, and the platform
// Owner approves it into a new agency with its first Owner (or rejects it). The public side never
// tells a caller whether an email is known.
describe('Agency registration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const savedEnv = new Map<string, string | undefined>();
  const sent: { to: string; subject: string; text: string }[] = [];
  const emails: string[] = [];
  const agencyIds: string[] = [];

  let platformBoss: TestUser;
  let platformManager: TestUser;
  let otherAgencyBoss: TestUser;
  let cookiePlatform: string;
  let cookieManager: string;
  let cookieOther: string;

  const http = () => request(app.getHttpServer());
  const pub = (path: string, body: object) =>
    http()
      .post(`/api/v1/agency-registrations/public${path}`)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const staffGet = (cookie: string, path = '') =>
    http().get(`/api/v1/agency-registrations${path}`).set('Cookie', cookie);
  const staffPost = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1/agency-registrations${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const newEmail = () => {
    const email = `deepa+${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  };
  const details = (email: string, extra: object = {}) => ({
    agencyName: 'Deepa Staffing',
    ownerName: 'Deepa',
    email,
    phone: '+91 98765 43210',
    password: PASSWORD,
    ...extra,
  });
  const mailsTo = (email: string) => sent.filter((m) => m.to === email);
  /** The token in the link of the latest mail to `email`. */
  const tokenFor = (email: string) => {
    const mails = mailsTo(email);
    const text = mails[mails.length - 1]!.text;
    const match = /\/register\/verify\/([A-Za-z0-9_-]{43})/.exec(text);
    return match![1]!;
  };
  const rowOf = (email: string) =>
    prisma.agencyRegistration.findFirstOrThrow({
      where: { email },
      orderBy: { createdAt: 'desc' },
    });
  /** Register and verify through the API; returns the registration id. */
  async function verified(email = newEmail()) {
    await pub('', details(email)).expect(202);
    await pub('/verify', { token: tokenFor(email) }).expect(200);
    return { email, id: (await rowOf(email)).id };
  }

  const factory: MailTransportFactory = () => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        const parsed = JSON.parse(info.message) as {
          to: { address: string }[];
          subject: string;
          text: string;
        };
        sent.push({
          to: parsed.to[0]!.address,
          subject: parsed.subject,
          text: parsed.text,
        });
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  beforeAll(async () => {
    for (const [key, value] of Object.entries(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: IntakeThrottle, useValue: { hit: () => {} } },
        { provide: MAIL_TRANSPORT_FACTORY, useValue: factory },
      ],
    }));
    const other = await prisma.agency.create({
      data: { name: 'Deepa Other Agency' },
    });
    agencyIds.push(other.id);
    platformBoss = await createDeepa('BOSS', null, { platformAdmin: true });
    platformManager = await createDeepa('MANAGER', platformBoss.id);
    otherAgencyBoss = await createDeepa('BOSS', null, { agencyId: other.id });
    cookiePlatform = await sessionFor(platformBoss);
    cookieManager = await sessionFor(platformManager);
    cookieOther = await sessionFor(otherAgencyBoss);
  });

  afterAll(async () => {
    const regs = await prisma.agencyRegistration.findMany({
      where: { email: { in: emails } },
      select: { agencyId: true },
    });
    for (const r of regs) if (r.agencyId) agencyIds.push(r.agencyId);
    await prisma.agencyRegistration.deleteMany({
      where: { email: { in: emails } },
    });
    const created = await prisma.user.findMany({
      where: { agencyId: { in: agencyIds } },
      select: { id: true },
    });
    const ids = [...userIds, ...created.map((u) => u.id)];
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: ids } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.subscriptionChange.deleteMany({
      where: { subscription: { agencyId: { in: agencyIds } } },
    });
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.agencyBranding.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: ids }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.leaveType.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe('public signup', () => {
    it('registers, mails a link and answers one receipt', async () => {
      const email = newEmail();
      const res = await pub('', details(email)).expect(202);
      expect(typeof res.body.message).toBe('string');
      const row = await rowOf(email);
      expect(row.status).toBe('PENDING_VERIFICATION');
      expect(row.phone).toBe('9876543210');
      expect(row.passwordHash).not.toBeNull();
      expect(row.passwordHash).not.toContain(PASSWORD);
      expect(row.agencyId).toBeNull();
      const mails = mailsTo(email);
      expect(mails).toHaveLength(1);
      // The secret is stored only as a hash.
      expect(row.verifyTokenHash).not.toBe(tokenFor(email));
      expect(mails[0]!.text).not.toContain(PASSWORD);
    });

    it('gives the same answer for a known sign-in, a pending request and a new email', async () => {
      const fresh = await pub('', details(newEmail())).expect(202);
      const asStaff = await pub('', details(platformBoss.email)).expect(202);
      const pendingEmail = newEmail();
      await pub('', details(pendingEmail)).expect(202);
      const again = await pub('', details(pendingEmail)).expect(202);
      expect(asStaff.body).toEqual(fresh.body);
      expect(again.body).toEqual(fresh.body);
      // A staff email gets no request and no mail, in any agency (T-1502).
      expect(
        await prisma.agencyRegistration.count({
          where: { email: platformBoss.email },
        }),
      ).toBe(0);
      expect(mailsTo(platformBoss.email)).toHaveLength(0);
      // A repeat keeps one open row (the cooldown holds the second mail back).
      expect(
        await prisma.agencyRegistration.count({
          where: { email: pendingEmail },
        }),
      ).toBe(1);
    });

    it('does not let a second signup overwrite the first one', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      await pub(
        '',
        details(email, { agencyName: 'Someone Else', ownerName: 'Intruder' }),
      ).expect(202);
      const row = await rowOf(email);
      expect(row.agencyName).toBe('Deepa Staffing');
      expect(row.ownerName).toBe('Deepa');
    });

    it('validates the body and refuses unknown fields', async () => {
      const email = newEmail();
      await pub('', details(email, { password: 'short' })).expect(400);
      await pub('', details(email, { agencyName: '  ' })).expect(400);
      await pub('', details('not-an-email')).expect(400);
      await pub('', details(email, { phone: '12345' })).expect(400);
      await pub('', details(email, { agencyId: BOOTSTRAP_AGENCY_ID })).expect(
        400,
      );
      await pub('', details(email, { status: 'APPROVED' })).expect(400);
      expect(await prisma.agencyRegistration.count({ where: { email } })).toBe(
        0,
      );
    });

    it('needs the X-Requested-With header like every write', async () => {
      await http()
        .post('/api/v1/agency-registrations/public')
        .send(details(newEmail()))
        .expect(403);
    });
  });

  describe('email check', () => {
    it('moves the request to waiting for approval, and a second click is fine', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      const token = tokenFor(email);
      const first = await pub('/verify', { token }).expect(200);
      expect(first.body).toEqual({
        agencyName: 'Deepa Staffing',
        status: 'PENDING_APPROVAL',
      });
      await pub('/verify', { token }).expect(200);
      const row = await rowOf(email);
      expect(row.status).toBe('PENDING_APPROVAL');
      expect(row.verifiedAt).not.toBeNull();
    });

    it('answers one 404 for a malformed, unknown or expired link', async () => {
      const bad = await pub('/verify', { token: 'short' });
      const unknown = await pub('/verify', {
        token: 'A'.repeat(43),
      });
      expect(bad.status).toBe(400);
      expect(unknown.status).toBe(404);
      const email = newEmail();
      await pub('', details(email)).expect(202);
      await prisma.agencyRegistration.updateMany({
        where: { email },
        data: { verifyExpiresAt: new Date(Date.now() - 1000) },
      });
      await pub('/verify', { token: tokenFor(email) }).expect(404);
      expect((await rowOf(email)).status).toBe('PENDING_VERIFICATION');
    });

    it('sends a new link only after the wait, and the old link stops working', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      const old = tokenFor(email);
      await pub('/resend', { email }).expect(202);
      expect(mailsTo(email)).toHaveLength(1);
      await prisma.agencyRegistration.updateMany({
        where: { email },
        data: { verifySentAt: new Date(Date.now() - 120_000) },
      });
      const unknown = await pub('/resend', { email: newEmail() }).expect(202);
      const known = await pub('/resend', { email }).expect(202);
      expect(known.body).toEqual(unknown.body);
      expect(mailsTo(email)).toHaveLength(2);
      await pub('/verify', { token: old }).expect(404);
      await pub('/verify', { token: tokenFor(email) }).expect(200);
    });
  });

  describe('review', () => {
    it('is closed to anyone but the Owner of the platform agency', async () => {
      await http().get('/api/v1/agency-registrations').expect(401);
      await staffGet(cookieManager).expect(403);
      await staffGet(cookieOther).expect(403); // an Owner of another agency
      const { id } = await verified();
      await staffGet(cookieOther, `/${id}`).expect(403);
      await staffPost(cookieOther, `/${id}/approve`).expect(403);
      await staffPost(cookieOther, `/${id}/reject`, { reason: 'No.' }).expect(
        403,
      );
      await staffPost(cookieManager, `/${id}/approve`).expect(403);
      const still = await prisma.agencyRegistration.findUniqueOrThrow({
        where: { id },
      });
      expect(still.status).toBe('PENDING_APPROVAL');
    });

    it('lists with filters and the waiting count, never a password or token', async () => {
      const { email } = await verified();
      const res = await staffGet(
        cookiePlatform,
        `?q=${encodeURIComponent(email)}`,
      ).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.waitingCount).toBeGreaterThanOrEqual(1);
      const item = res.body.items[0] as Record<string, unknown>;
      expect(item.status).toBe('PENDING_APPROVAL');
      expect(JSON.stringify(item)).not.toMatch(/password|token|Hash/i);
      const filtered = await staffGet(
        cookiePlatform,
        `?q=${encodeURIComponent(email)}&status=REJECTED`,
      ).expect(200);
      expect(filtered.body.total).toBe(0);
      await staffGet(cookiePlatform, '?status=NOPE').expect(400);
      await staffGet(cookiePlatform, '/not-a-uuid').expect(400);
      await staffGet(cookiePlatform, `/${randomUUID()}`).expect(404);
    });

    it('will not approve an unverified request', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      const row = await rowOf(email);
      await staffPost(cookiePlatform, `/${row.id}/approve`).expect(409);
      expect((await rowOf(email)).status).toBe('PENDING_VERIFICATION');
    });

    it('approves into a new agency with its first Owner who can sign in', async () => {
      const { email, id } = await verified();
      const res = await staffPost(cookiePlatform, `/${id}/approve`).expect(200);
      expect(res.body.status).toBe('APPROVED');
      expect(res.body.decidedBy.id).toBe(platformBoss.id);
      const agency = res.body.agency as { id: string; name: string };
      expect(agency.name).toBe('Deepa Staffing');
      expect(agency.id).not.toBe(BOOTSTRAP_AGENCY_ID);
      agencyIds.push(agency.id);

      const row = await prisma.agencyRegistration.findUniqueOrThrow({
        where: { id },
      });
      expect(row.passwordHash).toBeNull();
      expect(row.verifyTokenHash).toBeNull();
      const owner = await prisma.user.findFirstOrThrow({ where: { email } });
      expect(owner.role).toBe('BOSS');
      expect(owner.agencyId).toBe(agency.id);
      expect(await prisma.user.count({ where: { agencyId: agency.id } })).toBe(
        1,
      );
      expect(mailsTo(email).some((m) => /approved/.test(m.subject))).toBe(true);

      // A new agency starts with the platform's default look (T-1533, D-812).
      const look = await prisma.agencyBranding.findUniqueOrThrow({
        where: { agencyId: agency.id },
        select: { accentColor: true, tagline: true, logoKey: true },
      });
      expect(look).toEqual({
        accentColor: PLATFORM_BRANDING_DEFAULT.accentColor,
        tagline: PLATFORM_BRANDING_DEFAULT.tagline,
        logoKey: null,
      });

      // Approval starts the agency's trial (T-823, D-680), once.
      const subscription = await prisma.agencySubscription.findUniqueOrThrow({
        where: { agencyId: agency.id },
        select: { status: true, currentPeriodEnd: true },
      });
      expect(subscription.status).toBe('TRIALING');
      expect(subscription.currentPeriodEnd.getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect(
        await prisma.agencySubscription.count({
          where: { agencyId: agency.id },
        }),
      ).toBe(1);

      // The chosen password works, and the Owner sees their own agency only.
      const login = await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: PASSWORD })
        .expect(200);
      expect(login.body.agencyId).toBe(agency.id);
      const cookie = (login.headers['set-cookie'] as unknown as string[])
        .map((c) => c.split(';')[0])
        .join('; ');
      const staff = await http()
        .get('/api/v1/employees')
        .set('Cookie', cookie)
        .expect(200);
      expect((staff.body.items as { id: string }[]).map((u) => u.id)).toEqual([
        owner.id,
      ]);
      // A new agency's Owner is not the platform Owner.
      await staffGet(cookie).expect(403);
      // The registered name is the default branding name on the invoice and the notices (T-1514).
      const branding = await http()
        .get('/api/v1/agency-branding')
        .set('Cookie', cookie)
        .expect(200);
      expect(branding.body.agencyName).toBe('Deepa Staffing');
      const templates = await http()
        .get('/api/v1/agency-branding/templates')
        .set('Cookie', cookie)
        .expect(200);
      // The notice defaults say {{agencyName}}, filled at send time with the registered name.
      expect(JSON.stringify(templates.body)).toContain('{{agencyName}}');
      expect(
        await prisma.agencyNotificationTemplate.count({
          where: { agencyId: agency.id },
        }),
      ).toBe(0);
      await prisma.userSession.deleteMany({ where: { userId: owner.id } });
      await prisma.loginRecord.deleteMany({ where: { userId: owner.id } });
    });

    it('decides once', async () => {
      const { id } = await verified();
      await staffPost(cookiePlatform, `/${id}/approve`).expect(200);
      await staffPost(cookiePlatform, `/${id}/approve`).expect(409);
      await staffPost(cookiePlatform, `/${id}/reject`, {
        reason: 'Too late.',
      }).expect(409);
      expect(
        await prisma.agency.count({
          where: { registration: { id } },
        }),
      ).toBe(1);
      const row = await prisma.agencyRegistration.findUniqueOrThrow({
        where: { id },
      });
      if (row.agencyId) agencyIds.push(row.agencyId);
    });

    it('approves an email that staff of another agency already use, as a separate Owner', async () => {
      const { email, id } = await verified();
      const taken = await prisma.user.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          email,
          passwordHash: 'x',
          role: 'RECRUITER',
        },
      });
      userIds.push(taken.id);
      await staffPost(cookiePlatform, `/${id}/approve`).expect(200);
      expect((await rowOf(email)).status).toBe('APPROVED');
    });

    it('rejects with a reason, clears the password and mails the applicant', async () => {
      const { email, id } = await verified();
      await staffPost(cookiePlatform, `/${id}/reject`, {}).expect(400);
      await staffPost(cookiePlatform, `/${id}/reject`, { reason: '  ' }).expect(
        400,
      );
      const res = await staffPost(cookiePlatform, `/${id}/reject`, {
        reason: 'We could not verify the agency.',
      }).expect(200);
      expect(res.body.status).toBe('REJECTED');
      expect(res.body.rejectionReason).toBe('We could not verify the agency.');
      expect(res.body.agency).toBeNull();
      const row = await rowOf(email);
      expect(row.passwordHash).toBeNull();
      expect(await prisma.user.count({ where: { email } })).toBe(0);
      expect(mailsTo(email).some((m) => /could not approve/.test(m.text))).toBe(
        true,
      );
      // A rejected email may apply again, and the old link no longer opens.
      await pub('', details(email)).expect(202);
      expect(await prisma.agencyRegistration.count({ where: { email } })).toBe(
        2,
      );
    });

    it('shows approvals and rejections in the Audit Center for the platform Owner', async () => {
      const approved = await verified();
      await staffPost(cookiePlatform, `/${approved.id}/approve`).expect(200);
      const rejected = await verified();
      await staffPost(cookiePlatform, `/${rejected.id}/reject`, {
        reason: 'Audit trail check.',
      }).expect(200);
      const res = await request(app.getHttpServer())
        .get(
          `/api/v1/audit-events?actorId=${platformBoss.id}&area=ACCESS&q=Agency%20registration`,
        )
        .set('Cookie', cookiePlatform)
        .expect(200);
      const items = res.body.items as {
        action: string;
        detail: string | null;
        actor: { id: string } | null;
      }[];
      expect(
        items.some((i) => i.action === 'Agency registration approved'),
      ).toBe(true);
      const rej = items.find(
        (i) => i.action === 'Agency registration rejected',
      );
      expect(rej?.detail).toBe('Audit trail check.');
    });

    it('can reject a request whose email was never confirmed', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      const row = await rowOf(email);
      const token = tokenFor(email);
      await staffPost(cookiePlatform, `/${row.id}/reject`, {
        reason: 'Not a staffing agency.',
      }).expect(200);
      await pub('/verify', { token }).expect(404);
    });
  });

  // T-1511 (D-860): the platform admins are told of each confirmed request; stale unconfirmed ones are deleted.
  describe('platform notices and cleanup', () => {
    const noticesFor = (userId: string, registrationId: string) =>
      prisma.notification.findMany({
        where: {
          userId,
          kind: 'AGENCY_REQUEST_PENDING',
          documentKey: `agency-request:${registrationId}`,
        },
      });

    it('tells the platform admin once when the email is confirmed, and not before', async () => {
      const email = newEmail();
      await pub('', details(email)).expect(202);
      const row = await rowOf(email);
      expect(await noticesFor(platformBoss.id, row.id)).toHaveLength(0);
      await pub('/verify', { token: tokenFor(email) }).expect(200);
      // A second click on the link tells nobody again.
      await pub('/verify', { token: tokenFor(email) }).expect(200);
      const notices = await noticesFor(platformBoss.id, row.id);
      expect(notices).toHaveLength(1);
      expect(notices[0]!.message).toContain('Deepa Staffing');
      expect(await noticesFor(platformManager.id, row.id)).toHaveLength(0);
      expect(await noticesFor(otherAgencyBoss.id, row.id)).toHaveLength(0);
    });

    it('deletes unconfirmed registrations long after their link expired and keeps the rest', async () => {
      const notices = app.get(AgencyRegistrationNoticesService);
      const stale = newEmail();
      const recent = newEmail();
      const confirmed = newEmail();
      for (const email of [stale, recent]) {
        await pub('', details(email)).expect(202);
      }
      const confirmedId = (await verified(confirmed)).id;
      const day = 24 * 60 * 60 * 1000;
      await prisma.agencyRegistration.updateMany({
        where: { email: stale },
        data: {
          verifyExpiresAt: new Date(
            Date.now() - (AGENCY_UNCONFIRMED_KEEP_DAYS + 1) * day,
          ),
        },
      });
      await prisma.agencyRegistration.updateMany({
        where: { email: recent },
        data: { verifyExpiresAt: new Date(Date.now() - day) },
      });
      await prisma.agencyRegistration.update({
        where: { id: confirmedId },
        data: {
          verifyExpiresAt: new Date(
            Date.now() - (AGENCY_UNCONFIRMED_KEEP_DAYS + 1) * day,
          ),
        },
      });
      expect(await notices.purgeUnconfirmed()).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.agencyRegistration.count({ where: { email: stale } }),
      ).toBe(0);
      expect(
        await prisma.agencyRegistration.count({ where: { email: recent } }),
      ).toBe(1);
      expect(
        await prisma.agencyRegistration.count({ where: { email: confirmed } }),
      ).toBe(1);
    });
  });
});

// The real throttle (the file above stubs it): a sixth POST from one address in an hour is a 429.
describe('Agency registration throttle (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await bootApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 429 with Retry-After after five public submissions', async () => {
    const send = () =>
      request(app.getHttpServer())
        .post('/api/v1/agency-registrations/public/resend')
        .set('X-Requested-With', 'fetch')
        .send({ email: `deepa+${randomUUID()}@example.test` });
    for (let i = 0; i < 5; i += 1) await send().expect(202);
    const res = await send().expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
