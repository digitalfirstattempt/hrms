import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthEndOf,
  nextMonthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  DashboardResponse,
  DashboardTile,
} from './../src/dashboard/dto/dashboard.response.js';
import type { DashboardTrendsResponse } from './../src/dashboard/dto/trends.response.js';
import { dashboardTargets } from './../src/dashboard/targets.js';
import { monthStarts } from './../src/dashboard/revenue.service.js';
import type { InvoicePage } from './../src/invoices/dto/invoice.response.js';
import type { PaymentPage } from './../src/payments/dto/payment.response.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  createPaymentRow,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Dashboard revenue tiles, target against achievement and the six-month trend (T-808). The Manager
 * owns this spec's clients and has its own recruiters, so their numbers are exact; the Owner and
 * Accounts read a database the other spec files write to, so they are compared with the list or
 * report they link to and retried when a write lands between the two reads.
 */
describe('Dashboard revenue, targets and trends (e2e, T-808)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];

  const today = indiaDay(new Date());
  const starts = monthStarts(today, 6);
  const thisStart = starts[5];
  const lastStart = starts[4];
  const thisMonth = thisStart.slice(0, 7);
  /** A moment inside the India month starting `start`: noon on its second day. */
  const inMonth = (start: string) =>
    new Date(indiaDayStart(addDays(start, 1)).getTime() + 12 * 3_600_000);

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let ann: TestUser;
  let bea: TestUser;
  let dina: TestUser;
  let accounts: TestUser;
  let mine: { id: string; name: string };
  let theirs: { id: string; name: string };
  let myRequirementId: string;
  let theirRequirementId: string;

  const person = (role: Role, label: string, reportsToId: string | null) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function get<T>(user: TestUser, path: string, query = {}): Promise<T> {
    const res = await request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user))
      .expect(200);
    return res.body as T;
  }
  const dashboard = (user: TestUser) =>
    get<DashboardResponse>(user, '/dashboard');
  const trends = (user: TestUser) =>
    get<DashboardTrendsResponse>(user, '/dashboard/trends');
  const tileOf = (
    body: DashboardResponse,
    key: string,
  ): DashboardTile | undefined => body.tiles.find((t) => t.key === key);

  async function client(label: string, managerId: string) {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: row.id,
        title: `Deepa ${run} ${label} job`,
        openings: 10,
        createdById: boss.id,
      },
      select: { id: true },
    });
    requirementIds.push(requirement.id);
    return { ...row, requirementId: requirement.id };
  }

  async function invoice(
    owner: { id: string; name: string },
    total: number,
    date: string,
  ) {
    const half = Math.round((total * 18) / 118 / 2);
    return prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(addDays(today, 30)),
        subtotalPaise: total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: total,
        settledPaise: 0,
        status: 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
  }

  const payment = (
    invoiceId: string,
    amountPaise: number,
    receivedOn: string,
    extra: { tdsPaise?: number; archived?: boolean } = {},
  ) =>
    createPaymentRow(prisma, {
      data: {
        invoiceId,
        amountPaise,
        tdsPaise: extra.tdsPaise ?? 0,
        receivedOn: toDbDate(receivedOn),
        method: 'BANK_TRANSFER',
        recordedById: boss.id,
        archivedAt: extra.archived ? new Date() : null,
      },
    });

  async function submit(
    owner: TestUser,
    requirementId: string,
    options: { createdAt?: Date; joinedOn?: string; archived?: boolean } = {},
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: owner.id,
        stage: options.joinedOn ? 'JOINED' : 'INTERESTED',
        createdAt: options.createdAt ?? new Date(),
        archivedAt: options.archived ? new Date() : null,
        ...(options.joinedOn && {
          joining: {
            create: {
              joiningDate: toDbDate(options.joinedOn),
              createdById: manager.id,
            },
          },
        }),
      },
    });
  }

  /** Submissions and joinings of one person in one month, counted straight from the tables with no shared code. */
  async function direct(owner: TestUser, month: string) {
    const first = `${month}-01`;
    const live = {
      ownerId: owner.id,
      archivedAt: null,
      candidate: { archivedAt: null },
      requirement: { archivedAt: null },
    };
    return {
      submissions: await prisma.submission.count({
        where: {
          ...live,
          createdAt: {
            gte: indiaDayStart(first),
            lt: indiaDayStart(nextMonthStartOf(first)),
          },
        },
      }),
      joinings: await prisma.submission.count({
        where: {
          ...live,
          stage: 'JOINED',
          joining: {
            joiningDate: {
              gte: toDbDate(first),
              lt: toDbDate(nextMonthStartOf(first)),
            },
          },
        },
      }),
    };
  }

  async function listedInvoiced(user: TestUser, start: string) {
    const page = await get<InvoicePage>(user, '/invoices', {
      from: start,
      to: monthEndOf(start),
      pageSize: 1,
    });
    return page.invoicedPaise;
  }

  /** Retries a comparison that reads shared data twice, in case another spec file writes in between. */
  async function settles(check: () => Promise<void>) {
    let last: unknown;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await check();
        return;
      } catch (error) {
        last = error;
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
      }
    }
    throw last;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await person('BOSS', 'boss', null);
    manager = await person('MANAGER', 'manager', boss.id);
    otherManager = await person('MANAGER', 'other manager', boss.id);
    tl = await person('TL', 'tl', manager.id);
    ann = await person('RECRUITER', 'ann', tl.id);
    bea = await person('RECRUITER', 'bea', tl.id);
    const otherTl = await person('TL', 'other tl', otherManager.id);
    dina = await person('RECRUITER', 'dina', otherTl.id);
    accounts = await person('ACCOUNTS', 'accounts', manager.id);

    const own = await client('mine', manager.id);
    const other = await client('theirs', otherManager.id);
    mine = own;
    theirs = other;
    myRequirementId = own.requirementId;
    theirRequirementId = other.requirementId;

    // Money. Manager's clients: invoiced this month 1,180,000 + 590,000 and last month 2,360,000.
    // Payments: 800,000 and 300,000 (TDS 20,000 is not cash) this month, a reversed 500,000 this
    // month and 400,000 last month (neither counts). Another Manager's invoice and payment never show.
    const thisInvoice = await invoice(mine, 1_180_000, thisStart);
    const todayInvoice = await invoice(mine, 590_000, today);
    const lastInvoice = await invoice(mine, 2_360_000, monthEndOf(lastStart));
    await payment(thisInvoice.id, 800_000, thisStart);
    await payment(todayInvoice.id, 300_000, today, { tdsPaise: 20_000 });
    await payment(thisInvoice.id, 500_000, today, { archived: true });
    await payment(lastInvoice.id, 400_000, monthEndOf(lastStart));
    const theirInvoice = await invoice(theirs, 7_000_000, today);
    await payment(theirInvoice.id, 6_000_000, today);

    // Targets: this month for Ann and Bea (in the Manager's chain) and Dina (outside it), and a
    // past one for Ann that never counts toward this month.
    const target = (user: TestUser, month: string, s: number, j: number) =>
      prisma.performanceTarget.create({
        data: {
          userId: user.id,
          month: toDbDate(`${month}-01`),
          submissionsTarget: s,
          joiningsTarget: j,
          setById: manager.id,
        },
      });
    await target(ann, thisMonth, 20, 2);
    await target(bea, thisMonth, 10, 1);
    await target(dina, thisMonth, 99, 9);
    await target(ann, lastStart.slice(0, 7), 55, 5);

    // Pipeline over the six months. Ann: this month two live (one joined this month), one archived;
    // last month one live and one joined (dated this month, so it counts there), month 3 one.
    await submit(ann, myRequirementId, { joinedOn: today });
    await submit(ann, myRequirementId, { createdAt: inMonth(thisStart) });
    await submit(ann, myRequirementId, { archived: true });
    await submit(ann, myRequirementId, { createdAt: inMonth(lastStart) });
    await submit(ann, myRequirementId, {
      createdAt: inMonth(lastStart),
      joinedOn: addDays(lastStart, 3),
    });
    await submit(ann, myRequirementId, { createdAt: inMonth(starts[3]) });
    // Bea: one this month, two the first month of the chart.
    await submit(bea, myRequirementId, { createdAt: inMonth(thisStart) });
    await submit(bea, myRequirementId, { createdAt: inMonth(starts[0]) });
    await submit(bea, myRequirementId, { createdAt: inMonth(starts[0]) });
    // Dina works another Manager's client: never in the first Manager's numbers.
    await submit(dina, theirRequirementId, { createdAt: inMonth(thisStart) });
    await submit(dina, theirRequirementId, { joinedOn: today });
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.payment.deleteMany({
      where: { invoice: { clientId: { in: clientIds } } },
    });
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.performanceTarget.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('revenue tiles', () => {
    it('gives a Manager invoiced and collected for their own clients this month', async () => {
      const body = await dashboard(manager);
      expect(tileOf(body, 'revenueRaisedThisMonth')).toMatchObject({
        label: 'Invoiced this month',
        value: 1_770_000,
        unit: 'PAISE',
        href: `/invoices?month=${thisMonth}`,
      });
      // 800,000 + 300,000 cash: TDS, a reversed payment, last month and another Manager's are out.
      expect(tileOf(body, 'revenueCollectedThisMonth')).toMatchObject({
        label: 'Collected this month',
        value: 1_100_000,
        unit: 'PAISE',
        href: `/payments?month=${thisMonth}`,
      });
    });

    it('keeps another Manager’s money apart', async () => {
      const body = await dashboard(otherManager);
      expect(tileOf(body, 'revenueRaisedThisMonth')?.value).toBe(7_000_000);
      expect(tileOf(body, 'revenueCollectedThisMonth')?.value).toBe(6_000_000);
    });

    it.each<[string, () => TestUser]>([
      ['Owner', () => boss],
      ['Accounts', () => accounts],
    ])(
      'equals the invoice and payment lists for the %s',
      async (_label, who) => {
        await settles(async () => {
          const user = who();
          const body = await dashboard(user);
          const payments = await get<PaymentPage>(user, '/payments', {
            from: thisStart,
            to: monthEndOf(thisStart),
            pageSize: 1,
          });
          expect(tileOf(body, 'revenueRaisedThisMonth')?.value).toBe(
            await listedInvoiced(user, thisStart),
          );
          expect(tileOf(body, 'revenueCollectedThisMonth')?.value).toBe(
            payments.totalAmountPaise,
          );
        });
      },
    );

    it('leaves the tiles out for a Team Lead and a Recruiter', async () => {
      for (const user of [tl, ann]) {
        const body = await dashboard(user);
        expect(tileOf(body, 'revenueRaisedThisMonth')).toBeUndefined();
        expect(tileOf(body, 'revenueCollectedThisMonth')).toBeUndefined();
      }
    });
  });

  describe('target against achievement', () => {
    it('gives a Recruiter their own month', async () => {
      const body = await dashboard(ann);
      expect(body.targets).toEqual({
        month: thisMonth,
        scope: 'OWN',
        ...(await direct(ann, thisMonth)),
        submissionsTarget: 20,
        joiningsTarget: 2,
      });
      // Two live this month, one of which joined; the archived one is out.
      expect(body.targets).toMatchObject({ submissions: 2, joinings: 1 });
    });

    it('gives a Manager the sum over the recruiters in their chain, never another chain', async () => {
      const body = await dashboard(manager);
      const annNow = await direct(ann, thisMonth);
      const beaNow = await direct(bea, thisMonth);
      expect(body.targets).toEqual({
        month: thisMonth,
        scope: 'CHAIN',
        submissions: annNow.submissions + beaNow.submissions,
        joinings: annNow.joinings + beaNow.joinings,
        submissionsTarget: 30,
        joiningsTarget: 3,
      });
      expect(body.targets).toMatchObject({ submissions: 3, joinings: 1 });
      const other = await dashboard(otherManager);
      expect(other.targets).toMatchObject({
        scope: 'CHAIN',
        submissionsTarget: 99,
        joiningsTarget: 9,
        submissions: 2,
        joinings: 1,
      });
    });

    it('gives the Owner every recruiter and Accounts nothing', async () => {
      const body = await dashboard(boss);
      expect(body.targets).toMatchObject({ scope: 'CHAIN', month: thisMonth });
      expect(body.targets?.submissionsTarget).toBeGreaterThanOrEqual(129);
      expect(body.targets?.joiningsTarget).toBeGreaterThanOrEqual(12);
      expect((await dashboard(accounts)).targets).toBeUndefined();
    });

    it('gives a Team Lead their own month only while team leads have targets', async () => {
      // The setting is one row every spec file shares, so the two cases call the rule directly.
      const monthStart = thisStart;
      expect(
        await dashboardTargets(prisma, tl, monthStart, false),
      ).toBeUndefined();
      expect(await dashboardTargets(prisma, tl, monthStart, true)).toEqual({
        month: thisMonth,
        scope: 'OWN',
        submissions: 0,
        submissionsTarget: 0,
        joinings: 0,
        joiningsTarget: 0,
      });
    });
  });

  describe('trend', () => {
    it('gives a Manager six months of their own clients’ submissions and joinings, oldest first', async () => {
      const body = await trends(manager);
      expect(body.months.map((m) => m.month)).toEqual(
        starts.map((s) => s.slice(0, 7)),
      );
      // Submissions are by creation month; joinings by joining date and a live Joined submission.
      expect(body.months).toEqual([
        { month: starts[0].slice(0, 7), submissions: 2, joinings: 0 },
        { month: starts[1].slice(0, 7), submissions: 0, joinings: 0 },
        { month: starts[2].slice(0, 7), submissions: 0, joinings: 0 },
        { month: starts[3].slice(0, 7), submissions: 1, joinings: 0 },
        { month: lastStart.slice(0, 7), submissions: 2, joinings: 1 },
        { month: thisMonth, submissions: 3, joinings: 1 },
      ]);
      expect(body.months.every((m) => m.revenuePaise === undefined)).toBe(true);
    });

    it('equals the dashboard tile and a direct count for the current month', async () => {
      for (const user of [manager, ann]) {
        const trend = await trends(user);
        const tiles = await dashboard(user);
        expect(trend.months[5].joinings).toBe(
          tileOf(tiles, 'joiningsThisMonth')?.value,
        );
      }
      const annTrend = await trends(ann);
      expect(annTrend.months[5]).toEqual({
        month: thisMonth,
        ...(await direct(ann, thisMonth)),
      });
      expect(annTrend.months[4]).toEqual({
        month: lastStart.slice(0, 7),
        ...(await direct(ann, lastStart.slice(0, 7))),
      });
    });

    it('gives a Recruiter only their own and a Team Lead their team', async () => {
      const bea6 = await trends(bea);
      expect(bea6.months.map((m) => m.submissions)).toEqual([2, 0, 0, 0, 0, 1]);
      const tlTrend = await trends(tl);
      // The Team Lead's scope is themselves and their direct reports: Ann and Bea.
      expect(tlTrend.months[5]).toMatchObject({ submissions: 3, joinings: 1 });
      const dinaTrend = await trends(dina);
      expect(dinaTrend.months[5]).toMatchObject({
        submissions: 2,
        joinings: 1,
      });
    });

    it('gives Accounts revenue by month, equal to the Client billing report, and no pipeline', async () => {
      const billed = async (start: string) => {
        const report = await get<ReportResponse>(
          accounts,
          '/reports/CLIENT_BILLING',
          { from: start, to: monthEndOf(start), pageSize: 1 },
        );
        return report.totals[
          report.columns.findIndex((c) => c.key === 'invoiced')
        ];
      };
      // Accounts reads every client, so other spec files' invoices move the month totals. Read the
      // report on both sides of the trend and compare only when it did not move in between, so a
      // write that lands mid-read is retried instead of read as a difference.
      for (const [i, start] of starts.entries()) {
        await settles(async () => {
          const before = await billed(start);
          const body = await trends(accounts);
          const after = await billed(start);
          expect(body.months).toHaveLength(6);
          const month = body.months[i];
          expect(month.submissions).toBeUndefined();
          expect(month.joinings).toBeUndefined();
          expect(after).toBe(before);
          expect(month.revenuePaise).toBe(after);
        });
      }
    });

    it('gives the Owner the pipeline trend and no revenue (the revenue chart has it)', async () => {
      const body = await trends(boss);
      expect(body.months).toHaveLength(6);
      for (const month of body.months) {
        expect(month.revenuePaise).toBeUndefined();
        expect(month.submissions).toEqual(expect.any(Number));
      }
    });

    it('needs a session', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/dashboard/trends')
        .expect(401);
    });
  });
});
