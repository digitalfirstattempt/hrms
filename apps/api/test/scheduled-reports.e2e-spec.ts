import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import {
  MAIL_TRANSPORT_FACTORY,
  MailService,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ReportBuilderService } from './../src/reports/report-builder.service.js';
import { ReportsService } from './../src/reports/reports.service.js';
import { AgencyBrandingService } from './../src/agency-branding/agency-branding.service.js';
import { ScheduledReportRunner } from './../src/scheduled-reports/scheduled-report-runner.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Schedule = {
  id: string;
  owner: { id: string };
  kind: string;
  statusFilter: string | null;
  frequency: string;
  weekday: number | null;
  dayOfMonth: number | null;
  time: string;
  paused: boolean;
  recipients: { id: string }[];
  nextDueAt: string | null;
  lastRun: {
    dueAt: string;
    status: string;
    error: string | null;
    rowCount: number | null;
    recipientCount: number | null;
  } | null;
};

type Sent = {
  to: { address: string }[];
  subject: string;
  attachments: { filename: string; content: string; encoding: string }[];
};

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'reports@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <reports@example.test>',
};

/** ISO weekday of a `YYYY-MM-DD` day (1 Monday to 7 Sunday). */
function isoWeekday(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

// T-811 (F-075): scheduled report emails. The clock is the `now` handed to `runDue` and the mail
// relay is nodemailer's jsonTransport, so nothing is sent and nothing waits for a real minute.
describe('Scheduled reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: ScheduledReportRunner;
  const clientIds: string[] = [];
  const savedEnv = new Map<string, string | undefined>();
  const run = randomUUID().slice(0, 8);

  /** Every message the fake relay was handed. */
  const sent: Sent[] = [];
  let relayRefuses = false;

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'tl' | 'recruiter' | 'accounts',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const factory: MailTransportFactory = (): Transporter => {
    if (relayRefuses) {
      return {
        sendMail: () =>
          Promise.reject(
            new Error(
              `535 Authentication failed for ${MAIL_ENV.SMTP_PASSWORD}`,
            ),
          ),
        close: () => undefined,
      } as unknown as Transporter;
    }
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sent.push(JSON.parse(info.message) as Sent);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  /** The messages that went to one address. */
  const sentTo = (email: string) =>
    sent.filter((m) => m.to.some((t) => t.address === email));
  const csvOf = (message: Sent) =>
    Buffer.from(
      message.attachments[0].content,
      message.attachments[0].encoding as BufferEncoding,
    ).toString('utf8');

  /** The next Monday after today (India) at 09:00, and a minute later: the due time and a moment just after it. */
  const monday = (() => {
    const today = indiaDay(new Date());
    const day = addDays(today, (8 - isoWeekday(today)) % 7 || 7);
    const due = new Date(`${day}T09:00:00+05:30`);
    return { day, due, after: new Date(due.getTime() + 60_000) };
  })();

  const weekly = (recipientIds: string[], extra: object = {}) => ({
    kind: 'CLIENT',
    frequency: 'WEEKLY',
    weekday: 1,
    time: '09:00',
    recipientIds,
    ...extra,
  });

  async function create(
    cookie: string,
    recipientIds: string[],
    extra: object = {},
  ): Promise<Schedule> {
    const res = await post(
      cookie,
      '/scheduled-reports',
      weekly(recipientIds, extra),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Schedule;
  }

  const list = async (cookie: string) => {
    const res = await get(cookie, '/scheduled-reports?pageSize=100');
    expect(res.status).toBe(200);
    return (res.body as { items: Schedule[]; total: number }).items;
  };
  const runOf = async (cookie: string, id: string) =>
    (await list(cookie)).find((s) => s.id === id)?.lastRun ?? null;

  async function makeClient(label: string, managerId: string) {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${label} ${run}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  }

  let clientA: { id: string; name: string };
  let clientB: { id: string; name: string };

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
    runner = app.get(ScheduledReportRunner);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
      accounts: await sessionFor(accounts),
    };
    clientA = await makeClient('Textiles', manager.id);
    clientB = await makeClient('Mills', otherManager.id);
  });

  afterAll(async () => {
    const mine = { schedule: { ownerId: { in: userIds } } };
    await prisma.scheduledReportRun.deleteMany({ where: mine });
    await prisma.scheduledReportRecipient.deleteMany({ where: mine });
    await prisma.scheduledReport.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  describe('roles and validation', () => {
    it('is for the Owner and Managers only', async () => {
      for (const cookie of [cookies.tl, cookies.recruiter, cookies.accounts]) {
        expect((await get(cookie, '/scheduled-reports')).status).toBe(403);
        expect(
          (await post(cookie, '/scheduled-reports', weekly([manager.id])))
            .status,
        ).toBe(403);
      }
      for (const cookie of [cookies.boss, cookies.manager]) {
        expect((await get(cookie, '/scheduled-reports')).status).toBe(200);
      }
    });

    it.each([
      ['no recipient', { recipientIds: [] }, 'Choose at least one person.'],
      [
        'a weekly one without a weekday',
        { weekday: undefined },
        'Choose the weekday.',
      ],
      ['a time that is not HH:MM', { time: '9am' }, 'Enter the time as HH:MM'],
      ['an unknown report', { kind: 'NOPE' }, 'Choose a report.'],
      [
        'a monthly day past the 28th',
        { frequency: 'MONTHLY', dayOfMonth: 29 },
        'Choose a day from 1 to 28',
      ],
      [
        'a status on a report without one',
        { statusFilter: 'ACTIVE', kind: 'RECRUITER' },
        'This report has no status filter.',
      ],
      [
        'a status the report does not have',
        { statusFilter: 'NOPE' },
        'Choose a valid status.',
      ],
    ])('refuses %s', async (_name, extra, message) => {
      const res = await post(
        cookies.manager,
        '/scheduled-reports',
        weekly([manager.id], extra),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(JSON.stringify(res.body)).toContain(message);
    });

    it('refuses recipients outside the caller’s reach and archived ones', async () => {
      const outsider = await createDeepa('MANAGER', boss.id);
      const gone = await createDeepa('RECRUITER', tl.id, {
        archivedAt: new Date(),
      });
      for (const person of [otherManager, outsider, gone]) {
        const res = await post(
          cookies.manager,
          '/scheduled-reports',
          weekly([person.id]),
        );
        expect(res.status, JSON.stringify(res.body)).toBe(400);
      }
      // The Owner may send to a Manager outside any chain, and to Accounts.
      const owner = await post(
        cookies.boss,
        '/scheduled-reports',
        weekly([otherManager.id, accounts.id]),
      );
      expect(owner.status, JSON.stringify(owner.body)).toBe(201);
    });

    it('sends a client revenue report only to people whose role opens it (T-1767, D-2172, FLOW-016)', async () => {
      for (const person of [tl, recruiter]) {
        const res = await post(
          cookies.manager,
          '/scheduled-reports',
          weekly([person.id], { kind: 'CLIENT_PROFITABILITY' }),
        );
        expect(res.status, JSON.stringify(res.body)).toBe(400);
      }
      // A report without client revenue still goes to the team.
      await create(cookies.manager, [tl.id]);
      // An older schedule that names a TL never mails them the revenue report.
      const made = await create(cookies.boss, [accounts.id], {
        kind: 'CLIENT_PROFITABILITY',
      });
      await prisma.scheduledReportRecipient.create({
        data: { scheduleId: made.id, userId: tl.id },
      });
      await runner.runDue(monday.after);
      expect(
        sentTo(tl.email).filter((m) => m.subject.includes('profitability')),
      ).toHaveLength(0);
      expect(await runOf(cookies.boss, made.id)).toMatchObject({
        status: 'SENT',
        recipientCount: 1,
      });
    });

    it('offers only the people a report may go to in the recipient picker (T-2100)', async () => {
      const ids = async (query: string) => {
        const res = await get(
          cookies.manager,
          `/scheduled-reports/recipients?pageSize=100${query}`,
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return (res.body.items as { id: string }[]).map((p) => p.id);
      };
      const revenue = await ids('&kind=CLIENT_BILLING');
      expect(revenue).toContain(manager.id);
      expect(revenue).not.toContain(tl.id);
      expect(revenue).not.toContain(recruiter.id);
      const team = await ids('&kind=RECRUITER');
      expect(team).toEqual(expect.arrayContaining([tl.id, recruiter.id]));
      expect(await ids('')).toEqual(expect.arrayContaining([tl.id]));
      expect(
        (await get(cookies.manager, '/scheduled-reports/recipients?kind=NOPE'))
          .status,
      ).toBe(400);
    });

    it('saves a monthly schedule with its day and next due time', async () => {
      const made = await create(cookies.manager, [recruiter.id], {
        frequency: 'MONTHLY',
        dayOfMonth: 5,
        weekday: undefined,
        time: '08:30',
      });
      expect(made).toMatchObject({
        frequency: 'MONTHLY',
        dayOfMonth: 5,
        weekday: null,
        time: '08:30',
        paused: false,
        lastRun: null,
      });
      expect(new Date(made.nextDueAt ?? '').getTime()).toBeGreaterThan(
        Date.now(),
      );
    });
  });

  describe('a due schedule', () => {
    it('sends one mail with only the owner’s scope, once, even after a restart or two ticks at once', async () => {
      const schedule = await create(cookies.manager, [manager.id, tl.id]);
      expect(schedule.lastRun).toBeNull();
      const before = sentTo(manager.email).length;

      // Not yet: the due time is still ahead of this clock.
      await runner.runDue(new Date(monday.due.getTime() - 60_000));
      expect(await runOf(cookies.manager, schedule.id)).toBeNull();

      // Two ticks at the same moment: one of them wins the claim.
      const claimed = await Promise.all([
        runner.runDue(monday.after),
        runner.runDue(monday.after),
      ]);
      expect(claimed.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
      // A restart is a new runner over the same database.
      const restarted = new ScheduledReportRunner(
        prisma,
        app.get(ReportsService),
        app.get(MailService),
        app.get(AgencyBrandingService),
        app.get(ReportBuilderService),
      );
      await restarted.runDue(monday.after);
      await runner.runDue(new Date(monday.after.getTime() + 3_600_000));

      const mails = sentTo(manager.email).slice(before);
      expect(mails).toHaveLength(1);
      const mail = mails[0];
      expect(mail.to.map((t) => t.address).sort()).toEqual(
        [manager.email, tl.email].sort(),
      );
      expect(mail.attachments[0].filename).toMatch(
        /^client-performance-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/,
      );
      const csv = csvOf(mail);
      expect(csv).toContain(clientA.name);
      expect(csv).not.toContain(clientB.name);

      const last = await runOf(cookies.manager, schedule.id);
      expect(last).toMatchObject({
        dueAt: monday.due.toISOString(),
        status: 'SENT',
        error: null,
        recipientCount: 2,
      });
      expect(last?.rowCount).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.scheduledReportRun.count({
          where: { scheduleId: schedule.id },
        }),
      ).toBe(1);
    });

    it('covers the seven days before a weekly send and the month before a monthly one', async () => {
      const weeklyOne = await create(cookies.boss, [boss.id]);
      await runner.runDue(monday.after);
      const mail = sentTo(boss.email).at(-1);
      expect(mail?.attachments[0].filename).toBe(
        `client-performance-${addDays(monday.day, -7)}-to-${addDays(monday.day, -1)}.csv`,
      );
      expect((await runOf(cookies.boss, weeklyOne.id))?.status).toBe('SENT');

      const monthlyOne = await create(cookies.boss, [accounts.id], {
        frequency: 'MONTHLY',
        dayOfMonth: 5,
        weekday: undefined,
      });
      const firstOfNext = `${addDays(monday.day, 40).slice(0, 7)}-01`;
      const fifth = `${firstOfNext.slice(0, 8)}05`;
      const at = new Date(`${fifth}T09:30:00+05:30`);
      await runner.runDue(at);
      const prevMonthStart = `${addDays(firstOfNext, -1).slice(0, 7)}-01`;
      // Every weekly schedule is due again at this later clock, so look for the monthly file by name.
      expect(
        sentTo(accounts.email).map((m) => m.attachments[0].filename),
      ).toContain(
        `client-performance-${prevMonthStart}-to-${addDays(firstOfNext, -1)}.csv`,
      );
      expect((await runOf(cookies.boss, monthlyOne.id))?.status).toBe('SENT');
    });

    it('gives the Owner every client but a Manager only their own', async () => {
      const owner = await create(cookies.boss, [boss.id]);
      await runner.runDue(monday.after);
      const csv = csvOf(sentTo(boss.email).at(-1) as Sent);
      expect(csv).toContain(clientA.name);
      expect(csv).toContain(clientB.name);
      expect((await runOf(cookies.boss, owner.id))?.status).toBe('SENT');
    });

    it('skips a paused schedule, a deleted one, one resumed after its due time and one whose owner is archived', async () => {
      const paused = await create(cookies.manager, [manager.id]);
      const deleted = await create(cookies.manager, [manager.id]);
      const resumed = await create(cookies.manager, [manager.id]);
      const gone = await createDeepa('MANAGER', boss.id);
      const goneCookie = await sessionFor(gone);
      const archivedOwner = await create(goneCookie, [gone.id]);

      expect(
        (await post(cookies.manager, `/scheduled-reports/${paused.id}/pause`))
          .status,
      ).toBe(200);
      expect(
        (
          await post(
            cookies.manager,
            `/scheduled-reports/${deleted.id}/archive`,
          )
        ).status,
      ).toBe(200);
      await prisma.scheduledReport.update({
        where: { id: resumed.id },
        data: { activeFrom: new Date(monday.due.getTime() + 1_000) },
      });
      await prisma.user.update({
        where: { id: gone.id },
        data: { archivedAt: new Date() },
      });

      await runner.runDue(monday.after);
      for (const id of [paused.id, deleted.id, resumed.id, archivedOwner.id]) {
        expect(
          await prisma.scheduledReportRun.count({ where: { scheduleId: id } }),
        ).toBe(0);
      }

      // Resumed, it waits for its next due time and then sends.
      const back = await post(
        cookies.manager,
        `/scheduled-reports/${paused.id}/resume`,
      );
      expect(back.status).toBe(200);
      expect((back.body as Schedule).paused).toBe(false);
      await runner.runDue(new Date(monday.after.getTime() + 7 * 86_400_000));
      expect((await runOf(cookies.manager, paused.id))?.status).toBe('SENT');
      expect((await list(cookies.manager)).map((s) => s.id)).not.toContain(
        deleted.id,
      );
    });
  });

  describe('failures', () => {
    it('records a failed run with "Email is not set up." and sends nothing', async () => {
      const schedule = await create(cookies.manager, [manager.id]);
      const before = sent.length;
      const saved = process.env.SMTP_HOST;
      process.env.SMTP_HOST = '';
      try {
        await runner.runDue(monday.after);
      } finally {
        process.env.SMTP_HOST = saved;
      }
      expect(sent).toHaveLength(before);
      expect(await runOf(cookies.manager, schedule.id)).toMatchObject({
        status: 'FAILED',
        error: 'Email is not set up.',
        rowCount: null,
      });
      // The same due time is never tried again once mail is set up.
      await runner.runDue(monday.after);
      expect(sent).toHaveLength(before);
      expect((await runOf(cookies.manager, schedule.id))?.status).toBe(
        'FAILED',
      );
    });

    it('records the relay’s reason without the password', async () => {
      const schedule = await create(cookies.manager, [manager.id]);
      relayRefuses = true;
      try {
        await runner.runDue(monday.after);
      } finally {
        relayRefuses = false;
      }
      const last = await runOf(cookies.manager, schedule.id);
      expect(last?.status).toBe('FAILED');
      expect(last?.error).toContain('Authentication failed');
      expect(last?.error).not.toContain(MAIL_ENV.SMTP_PASSWORD);
    });

    it('mails the people who can still get it and fails when none can', async () => {
      const staying = await createDeepa('RECRUITER', tl.id);
      const leaving = await createDeepa('RECRUITER', tl.id);
      const partial = await create(cookies.manager, [staying.id, leaving.id]);
      const none = await create(cookies.manager, [leaving.id]);
      await prisma.user.update({
        where: { id: leaving.id },
        data: { archivedAt: new Date() },
      });
      await runner.runDue(monday.after);
      expect(sentTo(leaving.email)).toHaveLength(0);
      expect(sentTo(staying.email)).toHaveLength(1);
      expect(await runOf(cookies.manager, partial.id)).toMatchObject({
        status: 'SENT',
        recipientCount: 1,
      });
      expect(await runOf(cookies.manager, none.id)).toMatchObject({
        status: 'FAILED',
        error: 'None of the people this report goes to can get it any more.',
      });
    });

    it('fails a run when the owner can no longer open the report, reading their role fresh', async () => {
      const schedule = await create(cookies.manager, [manager.id]);
      // The owner can no longer open the report: the role is read fresh when it runs.
      await prisma.scheduledReport.update({
        where: { id: schedule.id },
        data: { kind: 'VENDOR' },
      });
      await prisma.user.update({
        where: { id: manager.id },
        data: { role: 'TL' },
      });
      try {
        await runner.runDue(monday.after);
      } finally {
        await prisma.user.update({
          where: { id: manager.id },
          data: { role: 'MANAGER' },
        });
      }
      expect(await runOf(cookies.manager, schedule.id)).toMatchObject({
        status: 'FAILED',
        error: 'You do not have permission to do this.',
      });
    });
  });

  describe('who sees which schedule', () => {
    it('keeps a Manager to their own and lets the Owner see and change all', async () => {
      const mine = await create(cookies.manager, [manager.id]);
      const theirs = await create(cookies.otherManager, [otherManager.id]);
      const managerIds = (await list(cookies.manager)).map((s) => s.id);
      expect(managerIds).toContain(mine.id);
      expect(managerIds).not.toContain(theirs.id);
      const ownerIds = (await list(cookies.boss)).map((s) => s.id);
      expect(ownerIds).toEqual(expect.arrayContaining([mine.id, theirs.id]));

      for (const action of ['pause', 'resume', 'archive']) {
        const res = await post(
          cookies.manager,
          `/scheduled-reports/${theirs.id}/${action}`,
        );
        expect(res.status, action).toBe(404);
      }
      expect(
        (await post(cookies.boss, `/scheduled-reports/${theirs.id}/pause`))
          .status,
      ).toBe(200);
    });

    it('answers 409 to pausing twice or resuming one that runs, and 404 to a deleted one', async () => {
      const made = await create(cookies.manager, [manager.id]);
      expect(
        (await post(cookies.manager, `/scheduled-reports/${made.id}/resume`))
          .status,
      ).toBe(409);
      expect(
        (await post(cookies.manager, `/scheduled-reports/${made.id}/pause`))
          .status,
      ).toBe(200);
      expect(
        (await post(cookies.manager, `/scheduled-reports/${made.id}/pause`))
          .status,
      ).toBe(409);
      const paused = await list(cookies.manager);
      expect(paused.find((s) => s.id === made.id)).toMatchObject({
        paused: true,
        nextDueAt: null,
      });
      expect(
        (await post(cookies.manager, `/scheduled-reports/${made.id}/archive`))
          .status,
      ).toBe(200);
      expect(
        (await post(cookies.manager, `/scheduled-reports/${made.id}/pause`))
          .status,
      ).toBe(404);
    });
  });
});
