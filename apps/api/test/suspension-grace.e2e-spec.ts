import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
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
import { PrismaService } from './../src/prisma/prisma.service.js';
import { AgencyAccessService } from './../src/subscriptions/agency-access.js';
import { SubscriptionNoticesService } from './../src/subscriptions/subscription-notices.service.js';
import { addDays } from './../src/subscriptions/subscription-rules.js';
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

type Access = {
  state: string;
  notice: string | null;
  nextState: string | null;
  canManageSubscription: boolean;
};

// T-826 (F-093, D-750): suspension and grace period. The access state follows the subscription; the global guard
// makes an agency read only, then suspended; expiry notices go out once per period; the Owner reactivates by
// subscribing and the platform operator by an explicit, audited action.
describe('Suspension and grace period (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const agencyIds: string[] = [];
  const savedEnv = new Map<string, string | undefined>();
  const sent: Record<string, unknown>[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const put = (cookie: string, path: string, body: object = {}) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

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

  let operator: TestUser;
  let operatorCookie: string;

  async function agency(label: string) {
    const created = await prisma.agency.create({
      data: { name: `${label} ${run}` },
    });
    agencyIds.push(created.id);
    const owner = await createDeepa('BOSS', null, { agencyId: created.id });
    const manager = await createDeepa('MANAGER', owner.id, {
      agencyId: created.id,
    });
    const cookie = await sessionFor(owner);
    const managerCookie = await sessionFor(manager);
    // The trial starts when the Owner first reads the subscription.
    await get(cookie, '/subscription').expect(200);
    const accounts = await createDeepa('ACCOUNTS', manager.id, {
      agencyId: created.id,
    });
    return { id: created.id, owner, manager, accounts, cookie, managerCookie };
  }

  /** Puts the agency's subscription in the given state. */
  async function setSub(
    agencyId: string,
    data: {
      status: 'TRIALING' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
      end: Date;
      cancelAtPeriodEnd?: boolean;
    },
  ) {
    await prisma.agencySubscription.update({
      where: { agencyId },
      data: {
        status: data.status,
        currentPeriodStart: addDays(data.end, -60),
        currentPeriodEnd: data.end,
        cancelAtPeriodEnd: data.cancelAtPeriodEnd ?? false,
        graceUntil: null,
      },
    });
  }

  const accessOf = async (cookie: string) =>
    (await get(cookie, '/subscription/access').expect(200)).body as Access;

  beforeAll(async () => {
    for (const [key, value] of Object.entries(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    operatorCookie = await sessionFor(operator);
  });

  afterAll(async () => {
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.supportRequestChange.deleteMany({
      where: { request: { agencyId: { in: agencyIds } } },
    });
    await prisma.supportRequest.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.agencyBranding.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('a new agency has full access, and a person who is not the Owner reads the state too', async () => {
    const a = await agency('Fresh');
    expect(await accessOf(a.cookie)).toMatchObject({
      state: 'FULL',
      notice: null,
      canManageSubscription: true,
    });
    const asManager = await accessOf(a.managerCookie);
    expect(asManager).toMatchObject({
      state: 'FULL',
      canManageSubscription: false,
    });
  });

  it('shows an ending notice in the last week of a trial and keeps full access', async () => {
    const a = await agency('Ending');
    await setSub(a.id, { status: 'TRIALING', end: addDays(new Date(), 5) });
    expect(await accessOf(a.cookie)).toMatchObject({
      state: 'FULL',
      notice: 'TRIAL_ENDING',
    });
    await put(a.cookie, '/agency-branding', { tagline: 'Hello' }).expect(200);
  });

  it('grace keeps everything working, read only blocks writes, suspended blocks everything but the way back', async () => {
    const a = await agency('Lapse');

    await setSub(a.id, { status: 'EXPIRED', end: addDays(new Date(), -2) });
    expect(await accessOf(a.cookie)).toMatchObject({
      state: 'GRACE',
      notice: 'LAPSED',
      nextState: 'RESTRICTED',
    });
    await put(a.cookie, '/agency-branding', { tagline: 'In grace' }).expect(
      200,
    );

    await setSub(a.id, { status: 'EXPIRED', end: addDays(new Date(), -10) });
    expect((await accessOf(a.cookie)).state).toBe('RESTRICTED');
    await get(a.cookie, '/agency-branding').expect(200);
    const blocked = await put(a.cookie, '/agency-branding', {
      tagline: 'Read only',
    }).expect(403);
    expect(blocked.body).toMatchObject({ code: 'AGENCY_RESTRICTED' });
    // The way back and help stay open.
    await post(a.cookie, '/support-requests', {
      category: 'BILLING',
      subject: `Plan ${run}`,
      description: 'We want to renew.',
    }).expect(201);

    await setSub(a.id, { status: 'EXPIRED', end: addDays(new Date(), -40) });
    expect((await accessOf(a.cookie)).state).toBe('SUSPENDED');
    const refused = await get(a.cookie, '/agency-branding').expect(403);
    expect(refused.body).toMatchObject({ code: 'AGENCY_SUSPENDED' });
    await get(a.cookie, '/auth/me').expect(200);
    await get(a.cookie, '/subscription/plans').expect(200);

    // The Owner reactivates by subscribing.
    await post(a.cookie, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    expect((await accessOf(a.cookie)).state).toBe('FULL');
    await put(a.cookie, '/agency-branding', { tagline: 'Back' }).expect(200);
  });

  it('refuses a person who is not the Owner on the subscription writes even while suspended', async () => {
    const a = await agency('Roles');
    await setSub(a.id, { status: 'EXPIRED', end: addDays(new Date(), -40) });
    await post(a.managerCookie, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(403);
    const res = await get(a.managerCookie, '/subscription/access').expect(200);
    expect((res.body as Access).state).toBe('SUSPENDED');
  });

  it('the platform agency is never restricted', async () => {
    const access = await app.get(AgencyAccessService).of(PLATFORM_AGENCY_ID);
    expect(access.state).toBe('FULL');
  });

  it('platform endpoints refuse everyone but the platform operator before any query', async () => {
    const a = await agency('Hands off');
    await get(a.cookie, '/platform/subscriptions').expect(403);
    await post(a.cookie, `/platform/subscriptions/${a.id}/suspend`, {
      reason: 'x',
    }).expect(403);
    await post(a.cookie, `/platform/subscriptions/${a.id}/reactivate`).expect(
      403,
    );
    await get(a.managerCookie, '/platform/subscriptions').expect(403);
    // The list shows other agencies, never the platform's own.
    const list = await get(
      operatorCookie,
      `/platform/subscriptions?q=${encodeURIComponent(`Hands off ${run}`)}`,
    ).expect(200);
    const body = list.body as {
      items: { agencyId: string; access: string }[];
      total: number;
    };
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({ agencyId: a.id, access: 'FULL' });
  });

  it('the operator suspends and reactivates with an audit row, and the Owner cannot undo a platform suspension', async () => {
    const a = await agency('Suspended');
    await post(operatorCookie, `/platform/subscriptions/${a.id}/suspend`, {
      reason: '',
    }).expect(400);
    await post(
      operatorCookie,
      `/platform/subscriptions/${PLATFORM_AGENCY_ID}/suspend`,
      { reason: 'No' },
    ).expect(400);
    await post(operatorCookie, `/platform/subscriptions/${a.id}/suspend`, {
      reason: 'Unpaid invoice',
    }).expect(204);
    await post(operatorCookie, `/platform/subscriptions/${a.id}/suspend`, {
      reason: 'Again',
    }).expect(409);
    expect(await accessOf(a.cookie)).toMatchObject({
      state: 'SUSPENDED',
      notice: 'SUSPENDED_BY_PLATFORM',
    });
    const refused = await get(a.cookie, '/agency-branding').expect(403);
    expect(refused.body).toMatchObject({ code: 'AGENCY_SUSPENDED' });
    // Subscribing does not lift a platform suspension.
    await post(a.cookie, '/subscription/subscribe', {
      planCode: 'STARTER',
      interval: 'MONTHLY',
    }).expect(200);
    expect((await accessOf(a.cookie)).state).toBe('SUSPENDED');

    await post(operatorCookie, `/platform/subscriptions/${a.id}/reactivate`, {
      note: 'Paid by bank transfer',
    }).expect(204);
    expect((await accessOf(a.cookie)).state).toBe('FULL');
    await post(
      operatorCookie,
      `/platform/subscriptions/${a.id}/reactivate`,
    ).expect(409);

    const log = await prisma.subscriptionChange.findMany({
      where: {
        subscription: { agencyId: a.id },
        action: { in: ['SUSPENDED', 'REACTIVATED'] },
      },
      orderBy: { createdAt: 'asc' },
      select: { action: true, changedById: true, toValue: true },
    });
    expect(log.map((l) => l.action)).toEqual(['SUSPENDED', 'REACTIVATED']);
    expect(log.every((l) => l.changedById === operator.id)).toBe(true);
    expect(JSON.stringify(log[0].toValue)).toContain('Unpaid invoice');
  });

  it('the operator reactivates a lapsed agency into a fresh grace period', async () => {
    const a = await agency('Late');
    await setSub(a.id, { status: 'EXPIRED', end: addDays(new Date(), -40) });
    expect((await accessOf(a.cookie)).state).toBe('SUSPENDED');
    await post(operatorCookie, `/platform/subscriptions/${a.id}/reactivate`, {
      note: 'Goodwill',
    }).expect(204);
    expect(await accessOf(a.cookie)).toMatchObject({
      state: 'GRACE',
      nextState: 'RESTRICTED',
    });
    await put(a.cookie, '/agency-branding', { tagline: 'Again' }).expect(200);
  });

  it('mails each expiry notice once per period, and again for a new period', async () => {
    const a = await agency('Notices');
    const to = a.owner.email;
    const mailsTo = () =>
      sent.filter((m) =>
        JSON.stringify((m as { to?: unknown }).to ?? '').includes(to),
      );
    const service = app.get(SubscriptionNoticesService);
    const now = new Date();

    await setSub(a.id, { status: 'TRIALING', end: addDays(now, 6) });
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(1);
    expect(JSON.stringify(mailsTo()[0])).toContain('ends in a week');
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(1);

    await setSub(a.id, {
      status: 'TRIALING',
      end: new Date(now.getTime() + 12 * 3_600_000),
    });
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(2);
    expect(JSON.stringify(mailsTo()[1])).toContain('ends tomorrow');

    const end = addDays(now, -1);
    await setSub(a.id, { status: 'EXPIRED', end });
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(3);
    expect(JSON.stringify(mailsTo()[2])).toContain('has ended');
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(3);

    // A period that is long past gets no mail.
    await setSub(a.id, { status: 'EXPIRED', end: addDays(now, -60) });
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(3);

    // A plan the Owner cancelled gets the week notice too; a plan that renews does not.
    await setSub(a.id, {
      status: 'ACTIVE',
      end: addDays(now, 5),
      cancelAtPeriodEnd: true,
    });
    await service.sendDue(now);
    expect(mailsTo()).toHaveLength(4);
    await setSub(a.id, { status: 'ACTIVE', end: addDays(now, 5) });
    await service.sendDue(addDays(now, 0));
    expect(mailsTo()).toHaveLength(4);
  });

  it('puts each expiry notice in the bell once per period for the Owner, Manager and Accounts', async () => {
    const a = await agency('Bell');
    const service = app.get(SubscriptionNoticesService);
    const now = new Date();
    const bell = (userId: string, kind: string) =>
      prisma.notification.findMany({
        where: { userId, kind: kind as 'SUBSCRIPTION_EXPIRY' },
        select: { message: true },
      });

    await setSub(a.id, { status: 'TRIALING', end: addDays(now, 6) });
    await service.sendDue(now);
    await service.sendDue(now);
    const owner = await bell(a.owner.id, 'SUBSCRIPTION_EXPIRY');
    expect(owner).toHaveLength(1);
    expect(owner[0].message).toContain('Choose a plan');
    for (const person of [a.manager, a.accounts]) {
      const got = await bell(person.id, 'SUBSCRIPTION_EXPIRY_INFO');
      expect(got).toHaveLength(1);
      expect(got[0].message).toContain('Ask the Owner');
      expect(await bell(person.id, 'SUBSCRIPTION_EXPIRY')).toHaveLength(0);
    }
    // The Owner sees it in their own unread count.
    const count = await get(a.cookie, '/notifications/unread-count').expect(
      200,
    );
    expect((count.body as { count: number }).count).toBeGreaterThanOrEqual(1);

    // The next notice, and a new period, each tell again.
    await setSub(a.id, {
      status: 'TRIALING',
      end: new Date(now.getTime() + 12 * 3_600_000),
    });
    await service.sendDue(now);
    expect(await bell(a.owner.id, 'SUBSCRIPTION_EXPIRY')).toHaveLength(2);
    expect(await bell(a.manager.id, 'SUBSCRIPTION_EXPIRY_INFO')).toHaveLength(
      2,
    );
  });

  it('writes the bell notice even while mail is not set up, once', async () => {
    const a = await agency('Bell no mail');
    const service = app.get(SubscriptionNoticesService);
    const now = new Date();
    await setSub(a.id, { status: 'TRIALING', end: addDays(now, 3) });
    delete process.env.SMTP_HOST;
    try {
      await service.sendDue(now);
      await service.sendDue(now);
    } finally {
      process.env.SMTP_HOST = MAIL_ENV.SMTP_HOST;
    }
    expect(
      await prisma.notification.count({
        where: { userId: a.owner.id, kind: 'SUBSCRIPTION_EXPIRY' },
      }),
    ).toBe(1);
  });

  it('keeps a notice open for a retry while mail is not set up', async () => {
    const a = await agency('No mail');
    const service = app.get(SubscriptionNoticesService);
    const now = new Date();
    await setSub(a.id, { status: 'TRIALING', end: addDays(now, 3) });
    const before = sent.length;
    delete process.env.SMTP_HOST;
    try {
      await service.sendDue(now);
    } finally {
      process.env.SMTP_HOST = MAIL_ENV.SMTP_HOST;
    }
    expect(sent.length).toBe(before);
    expect(
      await prisma.subscriptionNotice.count({
        where: { subscription: { agencyId: a.id } },
      }),
    ).toBe(0);
    await service.sendDue(now);
    expect(
      await prisma.subscriptionNotice.count({
        where: { subscription: { agencyId: a.id } },
      }),
    ).toBe(1);
  });

  it('never mails the platform agency', async () => {
    const owners = await prisma.user.findMany({
      where: { agencyId: PLATFORM_AGENCY_ID, role: 'BOSS' },
      select: { email: true },
    });
    await app.get(SubscriptionNoticesService).sendDue(new Date());
    const platformMails = sent.filter((m) =>
      owners.some((o) =>
        JSON.stringify((m as { to?: unknown }).to ?? '').includes(o.email),
      ),
    );
    expect(platformMails).toHaveLength(0);
  });
});
