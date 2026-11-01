import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES, type NotificationKind } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Item = { id: string; kind: NotificationKind; message: string };

/** Months no other spec file runs payroll for (payroll.e2e-spec uses 2001 and 2002, T-508 2003). */
const MONTH = '2004-03';
const OFF_MONTH = '2004-04';
const MONTHS = [MONTH, OFF_MONTH].map((m) => new Date(`${m}-01T00:00:00.000Z`));

// T-804 (D-124): the bell kinds added for F-065: payslip ready, expense asked and decided, policy to read and
// announcement posted. The `payslip.selfService` setting is stubbed in this app only (the real one is one row every
// spec file shares, and my-payslips.e2e-spec flips it).
describe('Notification kinds (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let selfService = true;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));
  const send = async (
    method: 'post' | 'put' | 'patch',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  /** The caller's bell rows of one kind, newest first. */
  const bell = async (user: TestUser, kind: NotificationKind) =>
    ((await get(user, `/notifications?kind=${kind}`)).body.items ??
      []) as Item[];
  const run = (user: TestUser, month: string) =>
    send('post', user, '/payslips/run', { month });

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let mutingRecruiter: TestUser;
  let outsider: TestUser;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [
        {
          provide: AppSettingsService,
          useValue: {
            get: async (key: keyof typeof APP_SETTINGS) =>
              key === 'payslip.selfService'
                ? selfService
                : APP_SETTINGS[key].default,
          },
        },
      ],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id, {
      salaryPaise: 2_000_000,
    });
    const tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id, {
      salaryPaise: 2_500_000,
    });
    mutingRecruiter = await createDeepa('RECRUITER', tl.id, {
      salaryPaise: 2_500_000,
    });
    const otherManager = await createDeepa('MANAGER', boss.id);
    outsider = await createDeepa('RECRUITER', otherManager.id);
  });

  afterAll(async () => {
    const ids = { in: userIds };
    await prisma.payslipDeduction.deleteMany({
      where: { payslip: { month: { in: MONTHS } } },
    });
    await prisma.payslipEarning.deleteMany({
      where: { payslip: { month: { in: MONTHS } } },
    });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: { month: { in: MONTHS } } },
    });
    await prisma.payslipVoid.deleteMany({
      where: { payslip: { month: { in: MONTHS } } },
    });
    await prisma.payslip.deleteMany({
      where: {
        OR: [
          { month: { in: MONTHS } },
          { userId: ids },
          { generatedById: ids },
        ],
      },
    });
    await prisma.expenseStatusChange.deleteMany({
      where: { expense: { submittedById: ids } },
    });
    await prisma.expense.deleteMany({ where: { submittedById: ids } });
    await prisma.policyAcknowledgement.deleteMany({
      where: { policy: { createdById: ids } },
    });
    await prisma.policyChange.deleteMany({
      where: { policy: { createdById: ids } },
    });
    await prisma.policy.deleteMany({ where: { createdById: ids } });
    await prisma.announcement.deleteMany({ where: { createdById: ids } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: ids, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: ids } });
    await app.close();
  });

  /**
   * Runs payroll for `month`, hands the answer to `check`, and removes the month's payslips at once. Deduction
   * components are global, so a payslip left behind would hold one that another spec file is about to delete.
   */
  async function runMonth(
    month: string,
    check: (status: number, body: unknown) => Promise<void>,
  ) {
    const date = new Date(`${month}-01T00:00:00.000Z`);
    try {
      const res = await run(accounts, month);
      await check(res.status, res.body);
    } finally {
      const where = { payslip: { month: date } };
      await prisma.payslipDeduction.deleteMany({ where });
      await prisma.payslipEarning.deleteMany({ where });
      await prisma.payslipEmployerContribution.deleteMany({ where });
      await prisma.payslip.deleteMany({ where: { month: date } });
    }
  }
  const slips = (user: TestUser, month: string) =>
    prisma.payslip.count({
      where: { userId: user.id, month: new Date(`${month}-01T00:00:00.000Z`) },
    });

  describe('payslip ready', () => {
    it('puts one bell item on a person when their payslip is written, none for a muted person, and not again on a repeat run', async () => {
      const muted = await send(
        'put',
        mutingRecruiter,
        '/notifications/preferences',
        { muted: ['PAYSLIP_READY'] },
      );
      expect(muted.status, JSON.stringify(muted.body)).toBe(200);

      await runMonth(MONTH, async (status, body) => {
        expect(status, JSON.stringify(body)).toBe(200);
        expect(
          (await bell(recruiter, 'PAYSLIP_READY')).map((n) => n.message),
        ).toEqual(['Your payslip for March 2004 is ready.']);
        // The payslip is written for the person who muted the notice; only the bell item is not.
        expect(await slips(mutingRecruiter, MONTH)).toBe(1);
        expect(await bell(mutingRecruiter, 'PAYSLIP_READY')).toEqual([]);
        // Accounts cannot open My payslips, so their link would be "No access".
        expect(await slips(accounts, MONTH)).toBe(1);
        expect(await bell(accounts, 'PAYSLIP_READY')).toEqual([]);

        await run(accounts, MONTH);
        expect(await bell(recruiter, 'PAYSLIP_READY')).toHaveLength(1);
      });
    });

    it('sends nothing while staff self-service is off', async () => {
      selfService = false;
      try {
        await runMonth(OFF_MONTH, async (status, body) => {
          expect(status, JSON.stringify(body)).toBe(200);
          expect(await slips(recruiter, OFF_MONTH)).toBe(1);
        });
      } finally {
        selfService = true;
      }
      expect(await bell(recruiter, 'PAYSLIP_READY')).toHaveLength(1);
    });

    it('lets the person mute it in Settings, but not an approval kind', async () => {
      const prefs = await get(recruiter, '/notifications/preferences');
      expect(prefs.status).toBe(200);
      const refused = await send(
        'put',
        recruiter,
        '/notifications/preferences',
        { muted: ['EXPENSE_DECIDED'] },
      );
      expect(refused.status).toBe(400);
    });
  });

  describe('expenses', () => {
    const body = {
      title: 'Cab',
      category: 'TRAVEL',
      amountPaise: 45_000,
      spentOn: '2026-10-09',
    };

    it("asks the submitter's manager when an expense is logged and tells the submitter the decision", async () => {
      const logged = await send('post', accounts, '/expenses', body);
      expect(logged.status, JSON.stringify(logged.body)).toBe(201);

      const asked = await bell(manager, 'EXPENSE_ASKED');
      expect(asked.map((n) => n.message)).toEqual([
        'Deepa logged an expense for your approval: Cab, ₹450.',
      ]);
      expect(await bell(accounts, 'EXPENSE_ASKED')).toEqual([]);

      const decided = await send(
        'post',
        manager,
        `/expenses/${logged.body.id}/reject`,
        { note: 'Not business' },
      );
      expect(decided.status, JSON.stringify(decided.body)).toBe(200);
      expect(
        (await bell(accounts, 'EXPENSE_DECIDED')).map((n) => n.message),
      ).toEqual(['Deepa rejected your expense: Cab.']);
      expect(await bell(manager, 'EXPENSE_DECIDED')).toEqual([]);
    });

    it('tells the Owner nothing about their own expense', async () => {
      const logged = await send('post', boss, '/expenses', body);
      expect(logged.status).toBe(201);
      await send('post', boss, `/expenses/${logged.body.id}/approve`);
      expect(await bell(boss, 'EXPENSE_ASKED')).toEqual([]);
      expect(await bell(boss, 'EXPENSE_DECIDED')).toEqual([]);
    });
  });

  describe('policies', () => {
    it('asks every other active person to read a new policy and again for a revision', async () => {
      const title = `Leave ${randomUUID()}`;
      const published = await send('post', boss, '/policies', {
        title,
        body: 'Apply a week ahead.',
      });
      expect(published.status, JSON.stringify(published.body)).toBe(201);
      for (const user of [manager, accounts, recruiter, outsider]) {
        const messages = (await bell(user, 'POLICY_PUBLISHED')).map(
          (n) => n.message,
        );
        expect(messages, user.id).toEqual([
          `Deepa published a policy: ${title}. Please read it and confirm.`,
        ]);
      }
      expect(await bell(boss, 'POLICY_PUBLISHED')).toEqual([]);

      const revised = await send(
        'patch',
        boss,
        `/policies/${published.body.id}`,
        { title, body: 'Apply two weeks ahead.', version: 1 },
      );
      expect(revised.status, JSON.stringify(revised.body)).toBe(200);
      expect(
        (await bell(recruiter, 'POLICY_PUBLISHED')).map((n) => n.message),
      ).toEqual([
        `Deepa published version 2 of ${title}. Please read it and confirm again.`,
        `Deepa published a policy: ${title}. Please read it and confirm.`,
      ]);
    });
  });

  describe('announcements', () => {
    it("tells the author's audience, up to two levels below, and nobody outside it", async () => {
      const title = `Update ${randomUUID()}`;
      const posted = await send('post', manager, '/announcements', {
        title,
        body: 'Team meeting at 10.',
      });
      expect(posted.status, JSON.stringify(posted.body)).toBe(201);
      for (const user of [accounts, recruiter]) {
        expect(
          (await bell(user, 'ANNOUNCEMENT_POSTED')).map((n) => n.message),
          user.id,
        ).toEqual([`Deepa posted an announcement: ${title}`]);
        // Everyone told can read it.
        const list = await get(user, `/announcements?q=${title}`);
        expect(list.body.total).toBe(1);
      }
      expect(await bell(outsider, 'ANNOUNCEMENT_POSTED')).toEqual([]);
      expect(await bell(manager, 'ANNOUNCEMENT_POSTED')).toEqual([]);
    });

    it('lets a person mute announcements', async () => {
      const before = (await bell(mutingRecruiter, 'ANNOUNCEMENT_POSTED'))
        .length;
      const saved = await send(
        'put',
        mutingRecruiter,
        '/notifications/preferences',
        {
          muted: ['ANNOUNCEMENT_POSTED'],
        },
      );
      expect(saved.status).toBe(200);
      await send('post', manager, '/announcements', {
        title: `Update ${randomUUID()}`,
        body: 'Again.',
      });
      expect(await bell(mutingRecruiter, 'ANNOUNCEMENT_POSTED')).toHaveLength(
        before,
      );
      expect(await bell(recruiter, 'ANNOUNCEMENT_POSTED')).toHaveLength(2);
    });
  });
});
