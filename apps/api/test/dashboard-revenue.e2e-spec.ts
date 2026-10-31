import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type { RevenueChartResponse } from './../src/dashboard/dto/revenue.response.js';
import { monthStarts } from './../src/dashboard/revenue.service.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Revenue chart on the dashboard (T-780, D-116). A Manager sees only their own clients, so their
 * months are exact numbers over this spec's clients, and each month equals the Client billing
 * report's Invoiced total for the same window. The Owner sees the shared database, so the Owner's
 * months are compared with the report and retried if another spec writes between the two reads.
 */
describe('Dashboard revenue chart (e2e, T-780)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const TARGET_KEY = 'revenue.monthlyTargetRupees';

  const today = indiaDay(new Date());
  const starts = monthStarts(today, 6);
  const thisStart = starts[5];
  const lastStart = starts[4];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;

  const person = (role: Role, label: string, reportsToId?: string) =>
    createDeepa(role, reportsToId ?? null, { name: `Deepa ${run} ${label}` });

  async function chart(
    user: TestUser,
    status = 200,
  ): Promise<RevenueChartResponse> {
    const res = await request(app.getHttpServer())
      .get('/api/v1/dashboard/revenue')
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as RevenueChartResponse;
  }

  /** The Client billing report's Invoiced total for a whole month, as the caller sees it. */
  async function reportInvoiced(user: TestUser, start: string) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/CLIENT_BILLING')
      .query({ from: start, to: monthEndOf(start), pageSize: 1 })
      .set('Cookie', await sessionFor(user))
      .expect(200);
    const body = res.body as ReportResponse;
    return body.totals[body.columns.findIndex((c) => c.key === 'invoiced')];
  }

  async function client(label: string, managerId: string) {
    const row = await prisma.client.create({
      data: {
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function invoice(
    owner: { id: string; name: string },
    options: { total: number; date: string; status?: 'ISSUED' | 'VOID' },
  ) {
    const half = Math.round((options.total * 18) / 118 / 2);
    await prisma.invoice.create({
      data: {
        ...invoiceNumbering(options.date),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(options.date),
        dueDate: toDbDate(addDays(today, 30)),
        subtotalPaise: options.total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: options.total,
        settledPaise: 0,
        status: options.status ?? 'ISSUED',
        createdById: boss.id,
      },
    });
  }

  async function setTarget(rupees: number) {
    await request(app.getHttpServer())
      .put(`/api/v1/settings/app/${TARGET_KEY}`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'e2e')
      .send({ value: rupees })
      .expect(200);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // No spec but this one writes the key; start from the default whatever an earlier run left.
    await prisma.appSetting.deleteMany({ where: { key: TARGET_KEY } });
    boss = await person('BOSS', 'boss');
    manager = await person('MANAGER', 'manager', boss.id);
    otherManager = await person('MANAGER', 'other', boss.id);
    const mine = await client('mine', manager.id);
    const second = await client('second', manager.id);
    const theirs = await client('theirs', otherManager.id);

    // Manager's own: this month 1,180,000 + 590,000; last month's last day 2,360,000; the month
    // before that's first day 1,000,000; a void invoice this month and a future month leave out.
    await invoice(mine, { total: 1_180_000, date: thisStart });
    await invoice(second, { total: 590_000, date: today });
    await invoice(mine, { total: 2_360_000, date: monthEndOf(lastStart) });
    await invoice(second, { total: 1_000_000, date: starts[3] });
    await invoice(mine, { total: 9_999_999, date: today, status: 'VOID' });
    // Another Manager's client: never in the first Manager's chart.
    await invoice(theirs, { total: 7_000_000, date: today });
    await invoice(theirs, { total: 3_000_000, date: lastStart });
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany({ where: { key: TARGET_KEY } });
    await prisma.appSettingChange.deleteMany({
      where: { settingKey: TARGET_KEY, changedById: { in: userIds } },
    });
    await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('gives a Manager six months of their own clients, oldest first, void and other clients left out', async () => {
    const body = await chart(manager);
    expect(body.months.map((m) => m.month)).toEqual(
      starts.map((s) => s.slice(0, 7)),
    );
    expect(body.months.map((m) => m.revenuePaise)).toEqual([
      0, 0, 0, 1_000_000, 2_360_000, 1_770_000,
    ]);
    // (1,770,000 - 2,360,000) / 2,360,000 = -25.0%
    expect(body.changePercent).toBe(-25);
  });

  it('puts a month-end and a month-start invoice in their own India months', async () => {
    const other = await chart(otherManager);
    expect(other.months[5].revenuePaise).toBe(7_000_000);
    expect(other.months[4].revenuePaise).toBe(3_000_000);
    expect(other.changePercent).toBe(133.3);
    expect(monthStartOf(monthEndOf(lastStart))).toBe(lastStart);
  });

  it('matches the Client billing report for the same months, for a Manager', async () => {
    const body = await chart(manager);
    for (const [i, start] of starts.entries()) {
      expect(await reportInvoiced(manager, start)).toBe(
        body.months[i].revenuePaise,
      );
    }
  });

  it('matches the Client billing report for the same months, for the Owner', async () => {
    let last = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const body = await chart(boss);
      const reports = await Promise.all(
        starts.map((s) => reportInvoiced(boss, s)),
      );
      const after = await chart(boss);
      last = JSON.stringify({ body, reports, after });
      if (
        JSON.stringify(body.months) === JSON.stringify(after.months) &&
        JSON.stringify(reports) ===
          JSON.stringify(body.months.map((m) => m.revenuePaise))
      ) {
        return;
      }
    }
    throw new Error(`Owner chart never matched Reports: ${last}`);
  });

  it('has no target until the Owner sets one, and the progress follows the saved value', async () => {
    const none = await chart(boss);
    expect(none.targetPaise).toBeNull();
    expect(none.progressPercent).toBeNull();

    await setTarget(200_000);
    const set = await chart(boss);
    expect(set.targetPaise).toBe(20_000_000);
    const thisMonth = set.months[5].revenuePaise;
    expect(set.progressPercent).toBe(
      Math.round((thisMonth * 1000) / 20_000_000) / 10,
    );

    await setTarget(100);
    const small = await chart(boss);
    expect(small.targetPaise).toBe(10_000);
    // Revenue past the target shows over 100.
    expect(small.progressPercent).toBeGreaterThan(100);

    await setTarget(0);
    const cleared = await chart(boss);
    expect(cleared.targetPaise).toBeNull();
    expect(cleared.progressPercent).toBeNull();
  });

  it('never gives a Manager the company target', async () => {
    await setTarget(200_000);
    const body = await chart(manager);
    expect(body.targetPaise).toBeNull();
    expect(body.progressPercent).toBeNull();
    await setTarget(0);
  });

  it('has a null change when last month had no revenue', async () => {
    const lonely = await person('MANAGER', 'lonely', boss.id);
    const body = await chart(lonely);
    expect(body.months.every((m) => m.revenuePaise === 0)).toBe(true);
    expect(body.changePercent).toBeNull();
  });

  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'refuses %s with 403',
    async (role) => {
      const user = await person(role, role.toLowerCase(), manager.id);
      await chart(user, 403);
    },
  );

  it('needs a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/revenue')
      .expect(401);
  });
});
