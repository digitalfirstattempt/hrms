import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { SAVED_BUILDER_REPORTS_MAX } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ScheduledReportRunner } from './../src/scheduled-reports/scheduled-report-runner.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Saved = {
  id: string;
  dataset: string;
  name: string;
  columns: string[];
  filter: string | null;
  period: string | null;
};

type Schedule = {
  id: string;
  kind: string | null;
  builderReport: { id: string; name: string; dataset: string } | null;
  lastRun: {
    status: string;
    error: string | null;
    rowCount: number | null;
  } | null;
};

type Sent = {
  to: { address: string }[];
  attachments: { filename: string; content: string; encoding: string }[];
};

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'reports@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <reports@example.test>',
};

function isoWeekday(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * Saved report builder definitions and their scheduled CSV mail (T-2300, D-22300): own-only save, list, re-run and
 * archive, then a schedule of a saved report through the same runner and mail as the standard reports.
 */
describe('Saved builder reports (e2e, T-2300)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: ScheduledReportRunner;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let capManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const savedEnv = new Map<string, string | undefined>();
  const sent: Sent[] = [];
  const run = randomUUID().slice(0, 8);
  const cookies = new Map<string, string>();
  const cookie = (user: TestUser) => cookies.get(user.id) ?? '';
  const http = () => request(app.getHttpServer());
  const get = (user: TestUser, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie(user));
  const post = (user: TestUser, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie(user))
      .send(body);
  const del = (user: TestUser, path: string) =>
    http()
      .delete(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie(user));

  const factory: MailTransportFactory = (): Transporter => {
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
  const sentTo = (email: string) =>
    sent.filter((m) => m.to.some((t) => t.address === email));

  const body = (name: string, extra: object = {}) => ({
    dataset: 'SUBMISSIONS',
    name: `${name} ${run}`,
    columns: ['candidate', 'job', 'stage'],
    ...extra,
  });
  async function save(user: TestUser, name: string, extra: object = {}) {
    const res = await post(user, '/saved-builder-reports', body(name, extra));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Saved;
  }

  /** The next Monday after today (India) at 09:00, and a minute later. */
  const monday = (() => {
    const today = indiaDay(new Date());
    const day = addDays(today, (8 - isoWeekday(today)) % 7 || 7);
    const due = new Date(`${day}T09:00:00+05:30`);
    return { due, after: new Date(due.getTime() + 60_000) };
  })();
  const schedule = (builderReportId: string, recipientIds: string[]) => ({
    builderReportId,
    frequency: 'WEEKLY',
    weekday: 1,
    time: '09:00',
    recipientIds,
  });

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
    capManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    for (const user of [
      boss,
      manager,
      otherManager,
      capManager,
      tl,
      recruiter,
      accounts,
    ]) {
      cookies.set(user.id, await sessionFor(user));
    }
  });

  afterAll(async () => {
    const mine = { schedule: { ownerId: { in: userIds } } };
    await prisma.scheduledReportRun.deleteMany({ where: mine });
    await prisma.scheduledReportRecipient.deleteMany({ where: mine });
    await prisma.scheduledReport.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.savedBuilderReport.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.user.deleteMany({
      where: {
        id: { in: userIds },
        reportsToId: { not: null },
        role: { in: ['RECRUITER', 'ACCOUNTS'] },
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null }, role: 'TL' },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  describe('save, list, re-run and archive', () => {
    it('needs a session and the builder role', async () => {
      expect((await http().get('/api/v1/saved-builder-reports')).status).toBe(
        401,
      );
      for (const user of [tl, recruiter, accounts]) {
        expect((await get(user, '/saved-builder-reports')).status).toBe(403);
        expect(
          (await post(user, '/saved-builder-reports', body('No'))).status,
        ).toBe(403);
      }
    });

    it('saves, lists, re-runs and archives a report for its owner', async () => {
      const saved = await save(manager, 'Pipeline', {
        period: 'LAST_30_DAYS',
        q: 'x',
      });
      expect(saved).toMatchObject({
        dataset: 'SUBMISSIONS',
        columns: ['candidate', 'job', 'stage'],
        period: 'LAST_30_DAYS',
      });

      const list = await get(manager, '/saved-builder-reports?pageSize=100');
      expect(list.status).toBe(200);
      expect(
        (list.body as { items: Saved[] }).items.map((s) => s.id),
      ).toContain(saved.id);

      const rerun = await get(
        manager,
        `/saved-builder-reports/${saved.id}/run`,
      );
      expect(rerun.status, JSON.stringify(rerun.body)).toBe(200);
      const result = rerun.body as {
        dataset: string;
        columns: { key: string }[];
        total: number;
        to: string;
      };
      expect(result.dataset).toBe('SUBMISSIONS');
      expect(result.columns.map((c) => c.key)).toEqual([
        'candidate',
        'job',
        'stage',
      ]);
      expect(result.to).toBe(indiaDay(new Date()));

      expect(
        (await del(manager, `/saved-builder-reports/${saved.id}`)).status,
      ).toBe(204);
      expect(
        (await get(manager, `/saved-builder-reports/${saved.id}`)).status,
      ).toBe(404);
      expect(
        (await get(manager, `/saved-builder-reports/${saved.id}/run`)).status,
      ).toBe(404);
      expect(
        (await del(manager, `/saved-builder-reports/${saved.id}`)).status,
      ).toBe(404);
      const row = await prisma.savedBuilderReport.findUnique({
        where: { id: saved.id },
        select: { archivedAt: true },
      });
      expect(row?.archivedAt).not.toBeNull();
      // The name is free again once archived.
      await save(manager, 'Pipeline');
    });

    it('keeps a report private: another person, the Owner included, gets 404', async () => {
      const saved = await save(manager, 'Private');
      for (const user of [otherManager, boss]) {
        expect(
          (await get(user, `/saved-builder-reports/${saved.id}`)).status,
        ).toBe(404);
        expect(
          (await get(user, `/saved-builder-reports/${saved.id}/run`)).status,
        ).toBe(404);
        expect(
          (await del(user, `/saved-builder-reports/${saved.id}`)).status,
        ).toBe(404);
        const list = await get(user, '/saved-builder-reports?pageSize=100');
        expect(
          (list.body as { items: Saved[] }).items.map((s) => s.id),
        ).not.toContain(saved.id);
      }
    });

    it('refuses a bad dataset, column, filter or name, and a repeated name', async () => {
      const bad = async (extra: object, status: number) =>
        expect(
          (await post(manager, '/saved-builder-reports', body('Bad', extra)))
            .status,
        ).toBe(status);
      await bad({ dataset: 'NOPE' }, 400);
      await bad({ columns: ['nope'] }, 400);
      await bad({ columns: [] }, 400);
      await bad({ dataset: 'CANDIDATES', columns: ['name'], filter: 'X' }, 400);
      await bad({ filter: 'NOT_A_STAGE' }, 400);
      await bad({ period: 'NEVER' }, 400);
      await bad({ name: '   ' }, 400);
      await save(manager, 'Twice');
      await bad({ name: `twice ${run}` }, 409);
    });

    it('stops at the cap', async () => {
      await prisma.savedBuilderReport.createMany({
        data: Array.from({ length: SAVED_BUILDER_REPORTS_MAX }, (_, i) => ({
          agencyId: capManager.agencyId,
          ownerId: capManager.id,
          dataset: 'SUBMISSIONS',
          name: `Cap ${i} ${run}`,
          columns: ['candidate'],
        })),
      });
      const res = await post(
        capManager,
        '/saved-builder-reports',
        body('Over'),
      );
      expect(res.status).toBe(409);
    });
  });

  describe('scheduled CSV mail', () => {
    it('validates the source, the owner and the recipients', async () => {
      const mine = await save(manager, 'Sched source');
      const foreign = await save(otherManager, 'Foreign source');
      const ok = await post(
        manager,
        '/scheduled-reports',
        schedule(mine.id, [manager.id]),
      );
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const made = ok.body as Schedule;
      expect(made.kind).toBeNull();
      expect(made.builderReport).toMatchObject({
        id: mine.id,
        name: mine.name,
        dataset: 'SUBMISSIONS',
      });

      // Neither or both of kind and builderReportId.
      const neither = await post(manager, '/scheduled-reports', {
        ...schedule(mine.id, [manager.id]),
        builderReportId: undefined,
      });
      expect(neither.status).toBe(400);
      const both = await post(manager, '/scheduled-reports', {
        ...schedule(mine.id, [manager.id]),
        kind: 'CLIENT',
      });
      expect(both.status).toBe(400);
      // Someone else's saved report and a missing one are 404.
      expect(
        (
          await post(
            manager,
            '/scheduled-reports',
            schedule(foreign.id, [manager.id]),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await post(
            manager,
            '/scheduled-reports',
            schedule(randomUUID(), [manager.id]),
          )
        ).status,
      ).toBe(404);
      // A person whose role cannot use the builder cannot get it.
      expect(
        (
          await post(
            manager,
            '/scheduled-reports',
            schedule(mine.id, [manager.id, tl.id]),
          )
        ).status,
      ).toBe(400);
      // The picker offers only builder roles.
      const picker = await get(
        manager,
        `/scheduled-reports/recipients?builderReportId=${mine.id}&pageSize=100`,
      );
      expect(picker.status).toBe(200);
      const ids = (picker.body as { items: { id: string }[] }).items.map(
        (p) => p.id,
      );
      expect(ids).toContain(manager.id);
      expect(ids).not.toContain(tl.id);
      expect(ids).not.toContain(accounts.id);
      expect(ids).not.toContain(recruiter.id);
      // Delete the schedule so the due-time test below sees only its own.
      expect(
        (await post(manager, `/scheduled-reports/${made.id}/archive`)).status,
      ).toBe(200);
    });

    it('sends the builder CSV once at the due time, drops an ineligible recipient, and skips an archived report', async () => {
      const saved = await save(manager, 'Mailed');
      const res = await post(
        manager,
        '/scheduled-reports',
        schedule(saved.id, [manager.id]),
      );
      expect(res.status).toBe(201);
      const sched = res.body as Schedule;
      // A recipient that cannot use the builder any more (role change after saving): added behind the API's back.
      await prisma.scheduledReportRecipient.create({
        data: { scheduleId: sched.id, userId: tl.id },
      });
      const before = sentTo(manager.email).length;

      await runner.runDue(new Date(monday.due.getTime() - 60_000));
      await Promise.all([
        runner.runDue(monday.after),
        runner.runDue(monday.after),
      ]);
      await runner.runDue(new Date(monday.after.getTime() + 3_600_000));

      const mails = sentTo(manager.email).slice(before);
      expect(mails).toHaveLength(1);
      expect(mails[0].to.map((t) => t.address)).toEqual([manager.email]);
      expect(sentTo(tl.email)).toHaveLength(0);
      const attachment = mails[0].attachments[0];
      expect(attachment.filename).toMatch(/^submissions-.*\.csv$/);
      const csv = Buffer.from(
        attachment.content,
        attachment.encoding as BufferEncoding,
      ).toString('utf8');
      expect(csv.replace('﻿', '').split('\r\n')[0]).toBe('Candidate,Job,Stage');
      const row = await prisma.scheduledReportRun.findFirst({
        where: { scheduleId: sched.id },
        select: { status: true, rowCount: true, recipientCount: true },
      });
      expect(row).toMatchObject({ status: 'SENT', recipientCount: 1 });

      // Deleting a saved report archives the schedules that mail it: nothing runs, nothing fails.
      const second = await save(manager, 'Mailed then deleted');
      const made = await post(
        manager,
        '/scheduled-reports',
        schedule(second.id, [manager.id]),
      );
      expect(made.status).toBe(201);
      const secondId = (made.body as Schedule).id;
      expect(
        (await del(manager, `/saved-builder-reports/${second.id}`)).status,
      ).toBe(204);
      const archived = await prisma.scheduledReport.findUnique({
        where: { id: secondId },
        select: { archivedAt: true },
      });
      expect(archived?.archivedAt).not.toBeNull();
      const mark = sentTo(manager.email).length;
      await runner.runDue(monday.after);
      expect(sentTo(manager.email)).toHaveLength(mark);
      expect(
        await prisma.scheduledReportRun.count({ where: { scheduleId: secondId } }),
      ).toBe(0);

      // A report archived behind the schedule's back still fails with a sentence and sends nothing.
      const third = await save(manager, 'Archived behind its back');
      const madeThird = await post(
        manager,
        '/scheduled-reports',
        schedule(third.id, [manager.id]),
      );
      const thirdId = (madeThird.body as Schedule).id;
      await prisma.savedBuilderReport.update({
        where: { id: third.id },
        data: { archivedAt: new Date() },
      });
      await runner.runDue(monday.after);
      expect(sentTo(manager.email)).toHaveLength(mark);
      const failed = await prisma.scheduledReportRun.findFirst({
        where: { scheduleId: thirdId },
        select: { status: true, error: true },
      });
      expect(failed?.status).toBe('FAILED');
      expect(failed?.error).toMatch(/saved report was deleted/);
    });
  });
});
