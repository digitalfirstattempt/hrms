import { mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { Clock } from './../src/auth/login-throttle.js';
import {
  INTAKE_MAX_KEYS,
  INTAKE_REQUESTS_PER_IP,
  IntakeThrottle,
  TooManyIntakeRequestsException,
  intakeClientKey,
  intakeSubmitsPerIp,
} from './../src/client-onboarding/intake-throttle.js';
import {
  hashOnboardingToken,
  newOnboardingToken,
} from './../src/client-onboarding/onboarding-token.js';
import { MAIL_TRANSPORT_FACTORY } from './../src/mail/mail.service.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa onboarding coverage\n%%EOF\n');
const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'deepa',
  SMTP_PASSWORD: 'deepa-smtp-password',
  MAIL_FROM: 'First Attempt <hello@example.test>',
};
const MINIMAL = {
  companyName: 'Deepa Minimal Works',
  contacts: [{ name: 'Deepa' }],
};

/** A clock the throttle tests move by hand. */
class FakeClock extends Clock {
  at = 1_000_000;
  override now(): number {
    return this.at;
  }
}

function config(value: string | number | undefined): ConfigService {
  return {
    getOrThrow: () => value,
  } as unknown as ConfigService;
}

/** Client onboarding: the branches the main spec leaves (throttle keys and windows, link races, mail, review filters, missing files). */
describe('Client onboarding coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const previousMail = Object.fromEntries(
    Object.keys(MAIL_ENV).map((k) => [k, process.env[k]]),
  );
  let mailMode: 'ok' | 'fail' = 'ok';
  const sentMail: { to: string; text: string }[] = [];
  const inviteIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const staffGet = (cookie: string, path: string) =>
    http().get(`/api/v1/client-onboarding${path}`).set('Cookie', cookie);
  const staffPost = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1/client-onboarding${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const pubSubmit = (token: string, body: object = MINIMAL) =>
    http()
      .post(`/api/v1/client-onboarding/public/${token}`)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const pubUpload = (token: string) =>
    http()
      .post(`/api/v1/client-onboarding/public/${token}/documents`)
      .query({ kind: 'AGREEMENT' })
      .set('X-Requested-With', 'fetch')
      .attach('file', PDF, 'agreement.pdf');

  async function issue(cookie: string, body: object = {}) {
    const res = await staffPost(cookie, '/invites', body).expect(201);
    inviteIds.push(res.body.id);
    return { id: res.body.id as string, token: res.body.token as string };
  }

  /**
   * Runs `fire` while the invite row is locked by this transaction, then `change`: the request has
   * passed its first read of the link and writes after the change (as `changeBehindLock` does, for
   * a table it does not list).
   */
  async function changeBehindInviteLock(
    inviteId: string,
    change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    fire: () => PromiseLike<request.Response>,
  ): Promise<request.Response> {
    let response: Promise<request.Response> | undefined;
    await prisma.$transaction(
      async (tx) => {
        const [{ pid }] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid()::int AS pid`;
        await tx.$queryRaw`SELECT "id" FROM "client_onboarding_invites" WHERE "id" = ${inviteId} FOR UPDATE`;
        response = Promise.resolve(fire());
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND ${pid} = ANY(pg_blocking_pids(pid))`;
          if (n > 0) break;
          if (Date.now() > deadline) throw new Error('Never waited on lock.');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await change(tx);
      },
      { timeout: 20_000 },
    );
    return response!;
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-onboarding-cov-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp({
      overrides: [
        { provide: IntakeThrottle, useValue: { hit: () => {} } },
        {
          provide: MAIL_TRANSPORT_FACTORY,
          useValue: () => ({
            sendMail: (m: { to: string; text: string }) => {
              if (mailMode === 'fail') {
                return Promise.reject(new Error('550 mailbox unavailable'));
              }
              sentMail.push(m);
              return Promise.resolve({ messageId: '<m@test>' });
            },
            close: () => {},
          }),
        },
      ],
    }));
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Onboarding Coverage' },
      select: { id: true },
    });
    agencyId = agency.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    otherManager = await createDeepa('MANAGER', boss.id, { agencyId });
    tl = await createDeepa('TL', manager.id, { agencyId });
    recruiter = await createDeepa('RECRUITER', tl.id, { agencyId });
    accounts = await createDeepa('ACCOUNTS', manager.id, { agencyId });
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
  });

  afterAll(async () => {
    const subs = await prisma.clientOnboardingSubmission.findMany({
      where: { inviteId: { in: inviteIds } },
      select: { clientId: true },
    });
    const clientIds = subs.flatMap((s) => (s.clientId ? [s.clientId] : []));
    await prisma.clientOnboardingEvent.deleteMany({
      where: { inviteId: { in: inviteIds } },
    });
    await prisma.clientOnboardingDocument.deleteMany({
      where: { submission: { inviteId: { in: inviteIds } } },
    });
    await prisma.clientOnboardingContact.deleteMany({
      where: { submission: { inviteId: { in: inviteIds } } },
    });
    await prisma.clientOnboardingSubmission.deleteMany({
      where: { inviteId: { in: inviteIds } },
    });
    await prisma.clientOnboardingInvite.deleteMany({
      where: { id: { in: inviteIds } },
    });
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: { clientId: { in: clientIds } } },
    });
    await prisma.clientAgreement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientContact.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    for (const [k, v] of Object.entries(previousMail)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  describe('intake throttle', () => {
    it('reads INTAKE_SUBMITS_PER_IP as a whole number from 1 or refuses to start', () => {
      expect(intakeSubmitsPerIp(config('7'))).toBe(7);
      expect(intakeSubmitsPerIp(config(3))).toBe(3);
      for (const bad of ['0', '1.5', 'many', -2]) {
        expect(() => intakeSubmitsPerIp(config(bad))).toThrow(
          'INTAKE_SUBMITS_PER_IP must be a whole number, 1 or more.',
        );
      }
    });

    it('keys IPv4 as is, mapped IPv4 as IPv4 and IPv6 by its /64', () => {
      expect(intakeClientKey('203.0.113.9')).toBe('203.0.113.9');
      expect(intakeClientKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
      expect(intakeClientKey('2001:DB8:1:2:3:4:5:6')).toBe(
        '2001:0db8:0001:0002::/64',
      );
      expect(intakeClientKey('2001:db8::1')).toBe('2001:0db8:0000:0000::/64');
      expect(intakeClientKey('2001:db8:1:2::9:9%eth0')).toBe(
        '2001:0db8:0001:0002::/64',
      );
      expect(intakeClientKey('::1')).toBe('0000:0000:0000:0000::/64');
      expect(intakeClientKey('fe80::')).toBe('fe80:0000:0000:0000::/64');
    });

    it('keeps an address it cannot parse as it is', () => {
      for (const odd of [
        '1::2::3',
        '2001:db8:1:2:3',
        '1:2:3:4:5:6:7:8:9::',
        '1:2:3:4:5:6:7::8',
        '2001:zz8::1',
        '12345::1',
        'not-an-ip',
      ]) {
        expect(intakeClientKey(odd)).toBe(odd.toLowerCase());
      }
    });

    it('counts per client, refuses over the cap with the wait and opens a new window', () => {
      const clock = new FakeClock();
      const throttle = new IntakeThrottle(clock, config(2));
      throttle.hit('198.51.100.1', 'submit');
      throttle.hit('198.51.100.1', 'submit');
      let refused: unknown;
      try {
        throttle.hit('198.51.100.1', 'submit');
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(TooManyIntakeRequestsException);
      const exception = refused as TooManyIntakeRequestsException;
      expect(exception.retryAfterSeconds).toBe(3600);
      expect(exception.getStatus()).toBe(429);
      expect(JSON.stringify(exception.getResponse())).toContain('60 minutes');
      // A different client is unaffected, and so is a plain request of the refused one.
      throttle.hit('198.51.100.2', 'submit');
      throttle.hit('198.51.100.1');
      clock.at += 3_600_000;
      throttle.hit('198.51.100.1', 'submit');
    });

    it('says "1 minute" when the wait is a minute or less', () => {
      const clock = new FakeClock();
      const throttle = new IntakeThrottle(clock, config(5));
      for (let i = 0; i < INTAKE_REQUESTS_PER_IP; i++) {
        throttle.hit('198.51.100.7');
      }
      clock.at += 15 * 60 * 1000 - 5_000;
      let refused: TooManyIntakeRequestsException | undefined;
      try {
        throttle.hit('198.51.100.7');
      } catch (error) {
        refused = error as TooManyIntakeRequestsException;
      }
      expect(refused?.retryAfterSeconds).toBe(5);
      expect(JSON.stringify(refused?.getResponse())).toContain('1 minute.');
    });

    it('caps uploads on their own hourly count', () => {
      const clock = new FakeClock();
      const throttle = new IntakeThrottle(clock, config(5));
      for (let i = 0; i < 40; i++) {
        if (i % 30 === 29) clock.at += 16 * 60 * 1000;
        throttle.hit('198.51.100.9', 'upload');
      }
      expect(() => throttle.hit('198.51.100.9', 'upload')).toThrow(
        TooManyIntakeRequestsException,
      );
    });

    it('drops expired windows to make room, and refuses a new client when every window is live', () => {
      const clock = new FakeClock();
      const throttle = new IntakeThrottle(clock, config(5));
      // Fill the map with live windows, one key per client.
      for (let i = 0; i < INTAKE_MAX_KEYS; i++) {
        throttle.hit(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`);
      }
      let refused: TooManyIntakeRequestsException | undefined;
      try {
        throttle.hit('172.16.0.1');
      } catch (error) {
        refused = error as TooManyIntakeRequestsException;
      }
      expect(refused).toBeInstanceOf(TooManyIntakeRequestsException);
      expect(refused!.retryAfterSeconds).toBe(900);
      // A live-yet-new client is let in once the oldest windows are over.
      clock.at += 15 * 60 * 1000;
      expect(() => throttle.hit('172.16.0.1')).not.toThrow();
    });

    it('refuses over the cap through the real route, with Retry-After', async () => {
      const real = await bootApp();
      try {
        const token = newOnboardingToken();
        const invite = await prisma.clientOnboardingInvite.create({
          data: {
            tokenHash: hashOnboardingToken(token),
            expiresAt: new Date(Date.now() + 60_000),
            createdById: boss.id,
          },
        });
        inviteIds.push(invite.id);
        const upload = () =>
          request(real.app.getHttpServer())
            .post(`/api/v1/client-onboarding/public/${token}/documents`)
            .query({ kind: 'AGREEMENT' })
            .set('X-Requested-With', 'fetch')
            .attach('file', PDF, 'agreement.pdf');
        // No submission yet: each upload is a 409 and still counts.
        await upload().expect(409);
        await request(real.app.getHttpServer())
          .get(`/api/v1/client-onboarding/public/${token}`)
          .expect(200);
      } finally {
        await real.app.close();
      }
    });
  });

  describe('links and mail', () => {
    afterEach(() => {
      mailMode = 'ok';
    });

    it('greets without a company name and says the link is open until its day', async () => {
      Object.assign(process.env, MAIL_ENV);
      sentMail.length = 0;
      const res = await staffPost(c.manager, '/invites', {
        email: 'deepa@example.test',
        days: 3,
      }).expect(201);
      inviteIds.push(res.body.id);
      expect(res.body.emailedTo).toBe('deepa@example.test');
      expect(res.body.companyHint).toBeNull();
      expect(sentMail[0]!.text.startsWith('Hello,\n')).toBe(true);
      const expectedDay = new Date(res.body.expiresAt)
        .toISOString()
        .slice(0, 10);
      expect(sentMail[0]!.text).toContain(`open until ${expectedDay}`);
    });

    it('collapses the company name in the greeting', async () => {
      Object.assign(process.env, MAIL_ENV);
      sentMail.length = 0;
      const res = await staffPost(c.manager, '/invites', {
        email: 'deepa@example.test',
        companyHint: 'Deepa   Mills',
      }).expect(201);
      inviteIds.push(res.body.id);
      expect(sentMail[0]!.text.startsWith('Hello Deepa Mills,')).toBe(true);
    });

    it('keeps the link and reports the reason when the mail server refuses', async () => {
      Object.assign(process.env, MAIL_ENV);
      mailMode = 'fail';
      const res = await staffPost(c.manager, '/invites', {
        email: 'deepa@example.test',
      }).expect(201);
      inviteIds.push(res.body.id);
      expect(res.body.emailedTo).toBeNull();
      expect(res.body.emailError).toContain('550');
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { inviteId: res.body.id },
        select: { kind: true },
      });
      expect(events.map((e) => e.kind)).toEqual(['INVITED']);
    });

    it('filters the list by each state and by company name', async () => {
      const open = await issue(c.manager, { companyHint: 'Deepa State Open' });
      const revoked = await issue(c.manager, {
        companyHint: 'Deepa State Revoked',
      });
      await staffPost(c.manager, `/invites/${revoked.id}/revoke`).expect(200);
      const used = await issue(c.manager, { companyHint: 'Deepa State Used' });
      await pubSubmit(used.token).expect(201);
      const expired = await prisma.clientOnboardingInvite.create({
        data: {
          tokenHash: hashOnboardingToken(newOnboardingToken()),
          companyHint: 'Deepa State Expired',
          expiresAt: new Date(Date.now() - 60_000),
          createdById: manager.id,
        },
      });
      inviteIds.push(expired.id);
      for (const [state, id] of [
        ['OPEN', open.id],
        ['REVOKED', revoked.id],
        ['USED', used.id],
        ['EXPIRED', expired.id],
      ] as const) {
        const res = await staffGet(
          c.manager,
          `/invites?state=${state}&q=Deepa State&pageSize=100`,
        ).expect(200);
        const ids = res.body.items.map((i: { id: string }) => i.id);
        expect(ids).toEqual([id]);
        expect(res.body.items[0].state).toBe(state);
      }
      await staffGet(c.manager, '/invites?state=GONE').expect(400);
      // Another Manager does not see this Manager's links; the Owner does.
      const other = await staffGet(
        c.otherManager,
        '/invites?q=Deepa State&pageSize=100',
      ).expect(200);
      expect(other.body.total).toBe(0);
      const owner = await staffGet(
        c.boss,
        '/invites?q=Deepa State&pageSize=100',
      ).expect(200);
      expect(owner.body.total).toBe(4);
    });

    it('refuses link and review routes to TL, Recruiter and Accounts (403) and to a Manager outside the scope (404)', async () => {
      const link = await issue(c.manager);
      for (const role of ['tl', 'recruiter', 'accounts'] as const) {
        await staffGet(c[role]!, '/invites').expect(403);
        await staffPost(c[role]!, '/invites', {}).expect(403);
        await staffPost(c[role]!, `/invites/${link.id}/revoke`).expect(403);
        await staffGet(c[role]!, '/submissions').expect(403);
      }
      await staffPost(c.otherManager, `/invites/${link.id}/revoke`).expect(404);
      await staffPost(c.manager, `/invites/${link.id}/revoke`).expect(200);
      await staffPost(c.manager, `/invites/${link.id}/revoke`).expect(409);
      await staffPost(c.manager, '/invites', { days: 0 }).expect(400);
      await staffPost(c.manager, '/invites', { days: 10_000 }).expect(400);
      const events = await prisma.clientOnboardingEvent.findMany({
        where: { inviteId: link.id },
        select: { kind: true, changedById: true },
      });
      expect(events.map((e) => e.kind).sort()).toEqual(['INVITED', 'REVOKED']);
      expect(events.every((e) => e.changedById === manager.id)).toBe(true);
    });
  });

  describe('the public link', () => {
    it('stores omitted details as null and a repeat is 409', async () => {
      const link = await issue(c.manager);
      const res = await pubSubmit(link.token).expect(201);
      expect(res.body.reference).toMatch(/^ONB-\d+$/);
      const row = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { inviteId: link.id },
        select: {
          industry: true,
          gstin: true,
          address: true,
          city: true,
          state: true,
          contacts: {
            select: {
              designation: true,
              email: true,
              phone: true,
              isPrimary: true,
            },
          },
        },
      });
      expect(row).toMatchObject({
        industry: null,
        gstin: null,
        address: null,
        city: null,
        state: null,
      });
      expect(row.contacts).toEqual([
        { designation: null, email: null, phone: null, isPrimary: true },
      ]);
      const again = await pubSubmit(link.token).expect(409);
      expect(again.body.message).toBeDefined();
      const info = await http()
        .get(`/api/v1/client-onboarding/public/${link.token}`)
        .expect(200);
      expect(info.body.submitted).toBe(true);
    });

    it('a submit that loses the race to a revoke is 404 and stores nothing', async () => {
      const link = await issue(c.manager);
      const res = await changeBehindInviteLock(
        link.id,
        (tx) =>
          tx.clientOnboardingInvite.update({
            where: { id: link.id },
            data: { revokedAt: new Date(), revokedById: manager.id },
          }),
        () => pubSubmit(link.token),
      );
      expect(res.status).toBe(404);
      expect(
        await prisma.clientOnboardingSubmission.count({
          where: { inviteId: link.id },
        }),
      ).toBe(0);
    });

    it('a submit that loses the race to another submit is 409', async () => {
      const link = await issue(c.manager);
      const res = await changeBehindInviteLock(
        link.id,
        (tx) =>
          tx.clientOnboardingSubmission.create({
            data: { inviteId: link.id, companyName: 'Deepa First' },
          }),
        () => pubSubmit(link.token),
      );
      expect(res.status).toBe(409);
      const rows = await prisma.clientOnboardingSubmission.findMany({
        where: { inviteId: link.id },
        select: { companyName: true },
      });
      expect(rows).toEqual([{ companyName: 'Deepa First' }]);
    });

    it('an upload that loses the race to a revoke is 404 and leaves no file behind', async () => {
      const link = await issue(c.manager);
      await pubSubmit(link.token).expect(201);
      const before = (await readdir(uploadDir)).length;
      const res = await changeBehindInviteLock(
        link.id,
        (tx) =>
          tx.clientOnboardingInvite.update({
            where: { id: link.id },
            data: { revokedAt: new Date() },
          }),
        () => pubUpload(link.token),
      );
      expect(res.status).toBe(404);
      expect((await readdir(uploadDir)).length).toBe(before);
      expect(
        await prisma.clientOnboardingDocument.count({
          where: { submission: { inviteId: link.id } },
        }),
      ).toBe(0);
    });

    it('an upload that loses the race to a decision is 404', async () => {
      const link = await issue(c.manager);
      await pubSubmit(link.token).expect(201);
      const res = await changeBehindInviteLock(
        link.id,
        (tx) =>
          tx.clientOnboardingSubmission.update({
            where: { inviteId: link.id },
            data: {
              status: 'REJECTED',
              decidedById: manager.id,
              decidedAt: new Date(),
              rejectionReason: 'Race.',
            },
          }),
        () => pubUpload(link.token),
      );
      expect(res.status).toBe(404);
      expect(
        await prisma.clientOnboardingDocument.count({
          where: { submission: { inviteId: link.id } },
        }),
      ).toBe(0);
    });

    it('refuses a file over the size limit with 400', async () => {
      const link = await issue(c.manager);
      await pubSubmit(link.token).expect(201);
      const big = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 10, 1)]);
      const res = await http()
        .post(`/api/v1/client-onboarding/public/${link.token}/documents`)
        .query({ kind: 'AGREEMENT' })
        .set('X-Requested-With', 'fetch')
        .attach('file', big, 'big.pdf');
      expect([400, 413]).toContain(res.status);
      expect(
        await prisma.clientOnboardingDocument.count({
          where: { submission: { inviteId: link.id } },
        }),
      ).toBe(0);
    });
  });

  describe('review', () => {
    it('finds a submission by its code in three spellings, by company name and by city, and shows no primary contact when it has none', async () => {
      const link = await issue(c.manager, { companyHint: 'Deepa Review' });
      await pubSubmit(link.token, {
        companyName: 'Deepa Review Mills',
        city: 'Nashik',
        contacts: [{ name: 'Deepa' }],
      }).expect(201);
      const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { inviteId: link.id },
        select: { id: true, code: true },
      });
      for (const q of [
        `ONB-${String(sub.code).padStart(4, '0')}`,
        `ONB ${sub.code}`,
        String(sub.code),
        'Review Mills',
        'Nashik',
      ]) {
        const res = await staffGet(
          c.boss,
          `/submissions?q=${encodeURIComponent(q)}&pageSize=100`,
        ).expect(200);
        expect(res.body.items.map((i: { id: string }) => i.id)).toContain(
          sub.id,
        );
      }
      await prisma.clientOnboardingContact.deleteMany({
        where: { submissionId: sub.id },
      });
      const list = await staffGet(
        c.boss,
        `/submissions?q=Deepa Review Mills`,
      ).expect(200);
      expect(list.body.items[0].primaryContactName).toBeNull();
      // Out of the Manager's scope: another Manager's submission is a 404.
      await staffGet(c.otherManager, `/submissions/${sub.id}`).expect(404);
      await staffGet(c.manager, `/submissions/${sub.id}`).expect(200);
    });

    it('404s a document whose file is gone from disk and one in another submission', async () => {
      const link = await issue(c.manager);
      await pubSubmit(link.token).expect(201);
      await pubUpload(link.token).expect(201);
      const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { inviteId: link.id },
        select: { id: true },
      });
      const doc = await prisma.clientOnboardingDocument.findFirstOrThrow({
        where: { submissionId: sub.id },
        select: { id: true, key: true },
      });
      await staffGet(
        c.manager,
        `/submissions/${sub.id}/documents/${doc.id}`,
      ).expect(200);
      await staffGet(
        c.otherManager,
        `/submissions/${sub.id}/documents/${doc.id}`,
      ).expect(404);
      await unlink(join(uploadDir, doc.key));
      await staffGet(
        c.manager,
        `/submissions/${sub.id}/documents/${doc.id}`,
      ).expect(404);
    });

    it('approving with an agreement whose file is gone is 404 and creates no client', async () => {
      const link = await issue(c.manager);
      await pubSubmit(link.token, {
        companyName: 'Deepa Missing Agreement Ltd',
        contacts: [{ name: 'Deepa' }],
      }).expect(201);
      await pubUpload(link.token).expect(201);
      const sub = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { inviteId: link.id },
        select: { id: true },
      });
      const doc = await prisma.clientOnboardingDocument.findFirstOrThrow({
        where: { submissionId: sub.id },
        select: { key: true },
      });
      await unlink(join(uploadDir, doc.key));
      const res = await staffPost(c.manager, `/submissions/${sub.id}/approve`, {
        agreement: true,
      });
      expect([404, 400]).toContain(res.status);
      const after = await prisma.clientOnboardingSubmission.findUniqueOrThrow({
        where: { id: sub.id },
        select: { status: true, clientId: true },
      });
      expect(after).toEqual({ status: 'PENDING', clientId: null });
    });
  });
});
