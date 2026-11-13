import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { AGENCY_UNCONFIRMED_KEEP_DAYS } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { AgencyRegistrationCleanupRunner } from './../src/agency-registrations/agency-registration-cleanup-runner.js';
import { AgencyRegistrationNoticesService } from './../src/agency-registrations/agency-registration-notices.service.js';
import { hashPassword } from './../src/auth/password.js';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { SubscriptionsService } from './../src/subscriptions/subscriptions.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};
const PASSWORD = 'correct-horse-battery';
const DAY = 24 * 60 * 60 * 1000;

/** Agency registration, the branches the main spec leaves: mail and trial failures, odd rows, paging the cleanup, the timer. */
describe('Agency registration, failure and timer branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const savedEnv = new Map<string, string | undefined>();
  const emails: string[] = [];
  const agencyIds: string[] = [];
  const vendorLoginEmails: string[] = [];
  const sent: { to: string; text: string }[] = [];
  let mailFails: 'error' | 'text' | false = false;
  let platformCookie: string;
  let platformBoss: TestUser;
  let helperAgencyId: string;

  const http = () => request(app.getHttpServer());
  const pub = (path: string, body: object) =>
    http()
      .post(`/api/v1/agency-registrations/public${path}`)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const staff = (method: 'get' | 'post', path = '', body: object = {}) =>
    http()
      [method](`/api/v1/agency-registrations${path}`)
      .set('Cookie', platformCookie)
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
    password: PASSWORD,
    ...extra,
  });
  const tokenFor = (email: string) => {
    const mails = sent.filter((m) => m.to === email);
    return /\/register\/verify\/([A-Za-z0-9_-]{43})/.exec(
      mails[mails.length - 1]!.text,
    )![1]!;
  };
  const rowOf = (email: string) =>
    prisma.agencyRegistration.findFirstOrThrow({ where: { email } });
  async function verified(email = newEmail()) {
    await pub('', details(email)).expect(202);
    await pub('/verify', { token: tokenFor(email) }).expect(200);
    return { email, id: (await rowOf(email)).id };
  }

  const factory: MailTransportFactory = () => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        if (mailFails === 'error') throw new Error('relay down');
        if (mailFails === 'text') throw 'relay down as text';
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        const parsed = JSON.parse(info.message) as {
          to: { address: string }[];
          text: string;
        };
        sent.push({ to: parsed.to[0]!.address, text: parsed.text });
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
    platformBoss = await createDeepa('BOSS', null, { platformAdmin: true });
    platformCookie = await sessionFor(platformBoss);
    const helper = await prisma.agency.create({
      data: { name: 'Deepa Vendor Home' },
    });
    helperAgencyId = helper.id;
    agencyIds.push(helper.id);
  });

  afterAll(async () => {
    const regs = await prisma.agencyRegistration.findMany({
      where: { email: { in: emails } },
      select: { agencyId: true },
    });
    for (const r of regs) if (r.agencyId) agencyIds.push(r.agencyId);
    await prisma.agencyRegistration.deleteMany({
      where: { OR: [{ email: { in: emails } }, { agencyName: 'Deepa Old' }] },
    });
    const created = await prisma.user.findMany({
      where: { agencyId: { in: agencyIds } },
      select: { id: true },
    });
    const ids = [...userIds, ...created.map((u) => u.id)];
    await prisma.vendorUser.deleteMany({
      where: { email: { in: vendorLoginEmails } },
    });
    await prisma.vendor.deleteMany({ where: { agencyId: helperAgencyId } });
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: ids } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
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

  afterEach(() => {
    mailFails = false;
  });

  describe('public side', () => {
    it('answers the same receipt when the mail cannot go out, and signs up with no phone', async () => {
      mailFails = 'error';
      const first = newEmail();
      const a = await pub('', details(first)).expect(202);
      expect((await rowOf(first)).phone).toBeNull();
      mailFails = 'text';
      const second = newEmail();
      const b = await pub('', details(second, { phone: '' })).expect(202);
      expect(b.body).toEqual(a.body);
      expect(sent.filter((m) => m.to === first || m.to === second)).toEqual([]);
    });

    it('treats the email of a vendor login like any known sign-in: the same receipt, no request, no mail', async () => {
      const email = newEmail();
      vendorLoginEmails.push(email);
      const vendor = await prisma.vendor.create({
        data: {
          agencyId: helperAgencyId,
          name: 'Deepa Vendor',
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876500001',
          ownerId: platformBoss.id,
          createdById: platformBoss.id,
          logins: {
            create: {
              email,
              isMain: true,
              passwordHash: await hashPassword(PASSWORD),
              createdById: platformBoss.id,
            },
          },
        },
        select: { id: true },
      });
      expect(vendor.id).toBeTruthy();
      await pub('', details(email)).expect(202);
      expect(await prisma.agencyRegistration.count({ where: { email } })).toBe(
        0,
      );
    });

    it('a signup that fails for another reason is a 500, and one waiting for approval gets the receipt and no mail', async () => {
      const spy = vi
        .spyOn(prisma.agencyRegistration, 'create')
        .mockRejectedValueOnce(new Error('db down'));
      try {
        await pub('', details(newEmail())).expect(500);
      } finally {
        spy.mockRestore();
      }
      const { email } = await verified();
      const before = sent.length;
      await pub('', details(email)).expect(202);
      await pub('/resend', { email }).expect(202);
      expect(sent).toHaveLength(before);
    });

    it('a failed notice to the platform never undoes the email check', async () => {
      for (const failure of [new Error('db down'), 'db gone']) {
        const email = newEmail();
        await pub('', details(email)).expect(202);
        const token = tokenFor(email);
        const spy = vi
          .spyOn(prisma.user, 'findMany')
          .mockRejectedValueOnce(failure);
        try {
          await pub('/verify', { token }).expect(200);
        } finally {
          spy.mockRestore();
        }
        expect((await rowOf(email)).status).toBe('PENDING_APPROVAL');
      }
    });
  });

  describe('decisions', () => {
    it('answers 404 for a request that does not exist, on read, approve and reject', async () => {
      const id = randomUUID();
      await staff('get', `/${id}`).expect(404);
      await staff('post', `/${id}/approve`).expect(404);
      await staff('post', `/${id}/reject`, { reason: 'No.' }).expect(404);
      await http()
        .get('/api/v1/agency-registrations/not-a-uuid')
        .set('Cookie', platformCookie)
        .expect(400);
    });

    it('lists by status and by search together, and the waiting count ignores both', async () => {
      const { email } = await verified();
      const res = await staff(
        'get',
        `?status=PENDING_APPROVAL&q=${encodeURIComponent(email.slice(0, 20))}`,
      ).expect(200);
      const body = res.body as {
        items: { email: string }[];
        waitingCount: number;
      };
      expect(body.items.map((i) => i.email)).toEqual([email]);
      expect(body.waitingCount).toBeGreaterThanOrEqual(1);
      await staff('get', '?status=NOPE').expect(400);
    });

    it('refuses to approve when the stored password is already gone, or the email is a vendor login', async () => {
      const gone = await verified();
      await prisma.agencyRegistration.update({
        where: { id: gone.id },
        data: { passwordHash: null },
      });
      await staff('post', `/${gone.id}/approve`).expect(409);
      const taken = await verified();
      vendorLoginEmails.push(taken.email);
      await prisma.vendor.create({
        data: {
          agencyId: helperAgencyId,
          name: 'Deepa Vendor Two',
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876500002',
          ownerId: platformBoss.id,
          createdById: platformBoss.id,
          logins: {
            create: {
              email: taken.email,
              isMain: true,
              passwordHash: await hashPassword(PASSWORD),
              createdById: platformBoss.id,
            },
          },
        },
      });
      const res = await staff('post', `/${taken.id}/approve`).expect(409);
      expect((res.body as { message: string }).message).toContain(
        'already belongs to a sign-in',
      );
    });

    it('approves even when the trial cannot start or the decision mail cannot go out', async () => {
      const subscriptions = app.get(SubscriptionsService);
      for (const [failure, mail] of [
        [new Error('trial failed'), 'error'],
        ['trial failed as text', 'text'],
      ] as const) {
        mailFails = false;
        const { id } = await verified();
        const spy = vi
          .spyOn(subscriptions, 'startTrial')
          .mockRejectedValueOnce(failure);
        mailFails = mail;
        try {
          const res = await staff('post', `/${id}/approve`).expect(200);
          const agency = (res.body as { agency: { id: string } }).agency;
          agencyIds.push(agency.id);
        } finally {
          spy.mockRestore();
        }
      }
    });

    it('rejects even when the decision mail cannot go out', async () => {
      const { id } = await verified();
      mailFails = 'text';
      const res = await staff('post', `/${id}/reject`, {
        reason: 'Not a staffing agency.',
      }).expect(200);
      expect((res.body as { status: string }).status).toBe('REJECTED');
    });
  });

  describe('cleanup', () => {
    it('deletes a long list of stale unconfirmed requests in steps and leaves a newer one', async () => {
      const notices = app.get(AgencyRegistrationNoticesService);
      const old = new Date('2000-01-01T00:00:00Z');
      await prisma.agencyRegistration.createMany({
        data: Array.from({ length: 501 }, () => ({
          agencyName: 'Deepa Old',
          ownerName: 'Deepa',
          email: newEmail(),
          passwordHash: 'x',
          verifyTokenHash: randomUUID(),
          verifyExpiresAt: old,
        })),
      });
      const keep = newEmail();
      await prisma.agencyRegistration.create({
        data: {
          agencyName: 'Deepa Old',
          ownerName: 'Deepa',
          email: keep,
          passwordHash: 'x',
          verifyTokenHash: randomUUID(),
          verifyExpiresAt: new Date(
            old.getTime() + (AGENCY_UNCONFIRMED_KEEP_DAYS + 40) * DAY,
          ),
        },
      });
      // A clock set in 2001 only reaches the rows above: nobody else's request is that old.
      const deleted = await notices.purgeUnconfirmed(
        new Date(old.getTime() + (AGENCY_UNCONFIRMED_KEEP_DAYS + 30) * DAY),
      );
      expect(deleted).toBe(501);
      expect(
        await prisma.agencyRegistration.count({ where: { email: keep } }),
      ).toBe(1);
    });

    it('the hourly timer starts once, runs at once, logs a failed run and stops', async () => {
      const notices = app.get(AgencyRegistrationNoticesService);
      const runner = app.get(AgencyRegistrationCleanupRunner);
      const purge = vi.spyOn(notices, 'purgeUnconfirmed').mockResolvedValue(0);
      try {
        runner.start();
        runner.start();
        const tick = () =>
          (runner as unknown as { tick(): Promise<void> }).tick();
        await tick();
        expect(purge).toHaveBeenCalled();
        purge.mockRejectedValueOnce(new Error('cleanup failed'));
        await tick();
        purge.mockRejectedValueOnce('cleanup failed as text');
        await tick();
        runner.onModuleDestroy();
        runner.onModuleDestroy();
      } finally {
        purge.mockRestore();
      }
    });
  });
});
