import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type ReportKind, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { rupeesText } from './../src/reports/report-csv.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Cells = Record<string, string | number | null>;

/**
 * Finance reports: client billing and expenses (T-604, D-063). Every client and expense carries
 * this run's id (clients in the name, expenses in the title) and every request searches for it
 * (`q`), so the numbers are exact in the shared database. Acceptance: Accounts opens a finance
 * report and its CSV equals the screen; a Manager sees the same invoice numbers as `GET /invoices`.
 */
describe('Finance reports (e2e, T-604)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const expenseIds: string[] = [];

  const today = indiaDay(new Date());
  const monthStart = monthStartOf(today);
  const lastMonthDay = addDays(monthStart, -1);
  const lastMonthStart = monthStartOf(lastMonthDay);
  const BIG = 2_000_000_000;

  /** A Deepa whose name carries this run's tag, so a search finds only this file's people. */
  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  const query = (extra: Record<string, string | number> = {}) => ({
    q: run,
    ...extra,
  });

  async function get(
    user: TestUser,
    path: string,
    extra: Record<string, string | number> = {},
    q = true,
  ) {
    return request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(q ? query(extra) : extra)
      .set('Cookie', await sessionFor(user));
  }

  async function report(
    user: TestUser,
    kind: ReportKind,
    extra: Record<string, string | number> = {},
  ): Promise<ReportResponse> {
    const res = await get(user, `/reports/${kind}`, extra);
    expect(res.status).toBe(200);
    return res.body as ReportResponse;
  }

  /** Rows by their first cell (the client, or "Month|Category" for expenses) as `{ column key: cell }`. */
  const rowsOf = (body: ReportResponse, keyOf = (c: Cells) => c.client) =>
    Object.fromEntries(
      body.items.map((row) => {
        const cells: Cells = Object.fromEntries(
          body.columns.map((c, i) => [c.key, row.cells[i]]),
        );
        return [String(keyOf(cells)), cells];
      }),
    ) as Record<string, Cells>;
  const totalsOf = (body: ReportResponse): Cells =>
    Object.fromEntries(body.columns.map((c, i) => [c.key, body.totals[i]]));

  async function client(label: string, managerId: string, boss: TestUser) {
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
    return row;
  }

  type Payment = { cash: number; tds?: number; reversed?: boolean };
  /** An invoice with its payments; `settledPaise` is the live cash plus TDS, as the payments API keeps it. */
  async function invoice(
    owner: { id: string; name: string },
    createdById: string,
    options: {
      total: number;
      date?: string;
      status?: 'ISSUED' | 'VOID';
      payments?: Payment[];
    },
  ) {
    const payments = options.payments ?? [];
    const settled = payments
      .filter((p) => !p.reversed)
      .reduce((sum, p) => sum + p.cash + (p.tds ?? 0), 0);
    const half = Math.round((options.total * 18) / 118 / 2);
    const invoiceDate = options.date ?? today;
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(invoiceDate),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(invoiceDate),
        dueDate: toDbDate(addDays(today, 30)),
        subtotalPaise: options.total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: options.total,
        settledPaise: settled,
        status: options.status ?? 'ISSUED',
        createdById,
        payments: {
          create: payments.map((p) => ({
            amountPaise: p.cash,
            tdsPaise: p.tds ?? 0,
            receivedOn: toDbDate(today),
            method: 'BANK_TRANSFER' as const,
            recordedBy: { connect: { id: createdById } },
            receipt: {
              create: {
                clientId: owner.id,
                amountPaise: p.cash,
                allocatedPaise: p.reversed ? 0 : p.cash,
                receivedOn: toDbDate(today),
                method: 'BANK_TRANSFER' as const,
                recordedById: createdById,
              },
            },
            ...(p.reversed && { archivedAt: new Date() }),
          })),
        },
      },
      select: { id: true },
    });
    return row.id;
  }

  async function expense(
    submittedById: string,
    options: {
      category: 'TRAVEL' | 'FOOD' | 'RENT';
      amountPaise: number;
      status?: 'PENDING' | 'APPROVED' | 'REJECTED';
      spentOn?: string;
      archived?: boolean;
    },
  ) {
    const row = await prisma.expense.create({
      data: {
        title: `Deepa ${run} ${options.category.toLowerCase()}`,
        category: options.category,
        amountPaise: options.amountPaise,
        spentOn: toDbDate(options.spentOn ?? today),
        status: options.status ?? 'APPROVED',
        submittedById,
        ...(options.archived && { archivedAt: new Date() }),
      },
      select: { id: true },
    });
    expenseIds.push(row.id);
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  /**
   * Owner → Manager → Accounts and TL → Recruiter, a second Manager. The Manager's clients Alpha
   * and Beta; the other Manager's Gamma and Delta (two ₹2 crore invoices: a total past the 32-bit
   * range, as D-039 allows for sums).
   */
  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager', boss.id);
    const otherManager = await person('MANAGER', 'other manager', boss.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    const tl = await person('TL', 'tl', manager.id);
    const recruiter = await person('RECRUITER', 'recruiter', tl.id);

    const alpha = await client('Alpha', manager.id, boss);
    const beta = await client('Beta', manager.id, boss);
    const gamma = await client('Gamma', otherManager.id, boss);
    const delta = await client('Delta', otherManager.id, boss);

    // Alpha: part paid with TDS and a reversed receipt that must not count; open; a void one;
    // and one dated long before this month.
    await invoice(alpha, accounts.id, {
      total: 1_180_000,
      payments: [
        { cash: 500_000, tds: 50_000 },
        { cash: 100_000, reversed: true },
      ],
    });
    await invoice(alpha, accounts.id, { total: 590_000 });
    await invoice(alpha, accounts.id, { total: 2_360_000, status: 'VOID' });
    await invoice(alpha, accounts.id, {
      total: 118_000,
      date: addDays(monthStart, -40),
    });
    await invoice(beta, accounts.id, {
      total: 236_000,
      payments: [{ cash: 236_000 }],
    });
    await invoice(gamma, accounts.id, { total: 118_000 });
    await invoice(delta, accounts.id, { total: BIG });
    await invoice(delta, accounts.id, {
      total: BIG,
      payments: [{ cash: 1_500_000_000 }],
    });

    // Expenses: this month and last, approved and pending, one rejected and one archived (both
    // left out), and the recruiter's, which only the Owner and Accounts see.
    await expense(accounts.id, { category: 'TRAVEL', amountPaise: 10_000 });
    await expense(accounts.id, {
      category: 'TRAVEL',
      amountPaise: 2_500,
      status: 'PENDING',
    });
    await expense(manager.id, { category: 'FOOD', amountPaise: 3_000 });
    await expense(accounts.id, {
      category: 'RENT',
      amountPaise: 99_999,
      status: 'REJECTED',
    });
    await expense(accounts.id, {
      category: 'TRAVEL',
      amountPaise: 5_000,
      archived: true,
    });
    await expense(accounts.id, {
      category: 'TRAVEL',
      amountPaise: 7_000,
      spentOn: lastMonthDay,
    });
    await expense(recruiter.id, { category: 'FOOD', amountPaise: 1_111 });

    return {
      boss,
      manager,
      otherManager,
      accounts,
      tl,
      recruiter,
      alpha,
      beta,
      gamma,
      delta,
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({
      where: { invoice: { clientId: { in: clientIds } } },
    });
    await prisma.receipt.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.invoice.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.expense.deleteMany({ where: { id: { in: expenseIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const name = (label: string) => `Deepa ${run} ${label}`;

  describe('Client billing', () => {
    const alpha = {
      invoices: 2,
      invoiced: 1_770_000,
      collected: 500_000,
      tds: 50_000,
      outstanding: 1_220_000,
    };
    const beta = {
      invoices: 1,
      invoiced: 236_000,
      collected: 236_000,
      tds: 0,
      outstanding: 0,
    };
    const gamma = {
      invoices: 1,
      invoiced: 118_000,
      collected: 0,
      tds: 0,
      outstanding: 118_000,
    };
    const delta = {
      invoices: 2,
      invoiced: 2 * BIG,
      collected: 1_500_000_000,
      tds: 0,
      outstanding: 2 * BIG - 1_500_000_000,
    };

    it('Accounts: invoiced, collected, TDS and outstanding per client, void and reversed left out', async () => {
      const body = await report(fx.accounts, 'CLIENT_BILLING');
      expect(body.title).toBe('Client billing');
      expect(body.columns.map((c) => c.label)).toEqual([
        'Client',
        'Code',
        'Invoices',
        'Invoiced',
        'Collected',
        'TDS',
        'Outstanding',
      ]);
      expect(body.columns.filter((c) => c.format === 'MONEY')).toHaveLength(4);
      const rows = rowsOf(body);
      expect(Object.keys(rows)).toEqual([
        name('Alpha'),
        name('Beta'),
        name('Delta'),
        name('Gamma'),
      ]);
      expect(rows[name('Alpha')]).toMatchObject(alpha);
      expect(rows[name('Beta')]).toMatchObject(beta);
      expect(rows[name('Gamma')]).toMatchObject(gamma);
      expect(rows[name('Delta')]).toMatchObject(delta);
      expect(rows[name('Alpha')].code).toMatch(/^CLI-\d{4,}$/);
      expect(body.total).toBe(4);
      // Totals are counted over every row, and invoiced less collected and TDS is outstanding.
      const totals = totalsOf(body);
      expect(totals).toMatchObject({
        client: 'Total',
        code: null,
        invoices: 6,
        invoiced: 1_770_000 + 236_000 + 118_000 + 2 * BIG,
        collected: 500_000 + 236_000 + 1_500_000_000,
        tds: 50_000,
      });
      expect(totals.outstanding).toBe(
        (totals.invoiced as number) -
          (totals.collected as number) -
          (totals.tds as number),
      );
    });

    it('Manager: only their own clients, with the same invoice numbers as GET /invoices', async () => {
      const body = await report(fx.manager, 'CLIENT_BILLING');
      const rows = rowsOf(body);
      expect(Object.keys(rows)).toEqual([name('Alpha'), name('Beta')]);
      expect(rows[name('Alpha')]).toMatchObject(alpha);

      const window = { from: body.from, to: body.to };
      const list = await get(fx.manager, '/invoices', window);
      expect(list.status).toBe(200);
      const invoices = list.body as {
        invoicedPaise: number;
        outstandingPaise: number;
        total: number;
        items: { status: string }[];
      };
      const totals = totalsOf(body);
      expect(totals.invoiced).toBe(invoices.invoicedPaise);
      expect(totals.outstanding).toBe(invoices.outstandingPaise);
      // The list also holds the void invoice; the report counts the issued ones only.
      expect(totals.invoices).toBe(
        invoices.items.filter((i) => i.status === 'ISSUED').length,
      );

      // Per client: the report row is the list filtered to that client.
      for (const [label, id] of [
        ['Alpha', fx.alpha.id],
        ['Beta', fx.beta.id],
      ] as const) {
        const one = await get(fx.manager, '/invoices', {
          ...window,
          clientId: id,
        });
        const row = rows[name(label)];
        expect(row.invoiced).toBe(one.body.invoicedPaise);
        expect(row.outstanding).toBe(one.body.outstandingPaise);
      }
    });

    it('the Owner sees every client, and Accounts has the same numbers as the Owner', async () => {
      const owner = await report(fx.boss, 'CLIENT_BILLING');
      const accounts = await report(fx.accounts, 'CLIENT_BILLING');
      expect(owner.items).toEqual(accounts.items);
      expect(owner.totals).toEqual(accounts.totals);
      const other = await report(fx.otherManager, 'CLIENT_BILLING');
      expect(Object.keys(rowsOf(other))).toEqual([
        name('Delta'),
        name('Gamma'),
      ]);
    });

    it('window and search: a wide window adds the old invoice, a search narrows the rows', async () => {
      const wide = await report(fx.accounts, 'CLIENT_BILLING', {
        from: addDays(monthStart, -60),
        to: today,
      });
      expect(rowsOf(wide)[name('Alpha')]).toMatchObject({
        invoices: 3,
        invoiced: 1_770_000 + 118_000,
      });
      const none = await report(fx.accounts, 'CLIENT_BILLING', {
        from: addDays(today, -400),
        to: addDays(today, -300),
      });
      expect(none.items).toEqual([]);
      expect(none.total).toBe(0);
      expect(none.totals).toEqual(['Total', null, 0, 0, 0, 0, 0]);
      const only = await report(fx.accounts, 'CLIENT_BILLING', {
        q: `${run} beta`,
      });
      expect(only.items.map((r) => r.cells[0])).toEqual([name('Beta')]);
      expect(totalsOf(only)).toMatchObject({ invoiced: 236_000 });
    });

    it('pages with totals over every row', async () => {
      const all = await report(fx.accounts, 'CLIENT_BILLING');
      const first = await report(fx.accounts, 'CLIENT_BILLING', {
        pageSize: 3,
      });
      const second = await report(fx.accounts, 'CLIENT_BILLING', {
        pageSize: 3,
        page: 2,
      });
      expect(first.items).toHaveLength(3);
      expect(first.total).toBe(4);
      expect(first.totals).toEqual(all.totals);
      expect([...first.items, ...second.items]).toEqual(all.items);
    });

    it('cost centre: narrows rows and totals to the invoices of that cost centre, any case', async () => {
      const cc = `CC-${run}`;
      const beta = await prisma.client.findFirstOrThrow({
        where: { name: name('Beta') },
      });
      await prisma.invoice.updateMany({
        where: { clientId: beta.id },
        data: {
          costCentre: cc,
          kind: 'STAFFING',
          site: 'Pune',
          siteKey: 'pune',
          billingMonth: new Date('2020-01-01'),
        },
      });
      const body = await report(fx.accounts, 'CLIENT_BILLING', {
        costCentre: cc.toLowerCase(),
      });
      expect(body.items.map((r) => r.cells[0])).toEqual([name('Beta')]);
      expect(totalsOf(body)).toMatchObject({ invoices: 1, invoiced: 236_000 });
      const csv = await get(fx.accounts, '/reports/CLIENT_BILLING/export', {
        costCentre: cc,
      });
      expect(csv.status).toBe(200);
      expect(csv.text).toContain(name('Beta'));
      expect(csv.text).not.toContain(name('Alpha'));
      const none = await report(fx.accounts, 'CLIENT_BILLING', {
        costCentre: 'NOPE',
      });
      expect(none.items).toEqual([]);
      const other = await get(fx.accounts, '/reports/EXPENSES', {
        costCentre: cc,
      });
      expect(other.status).toBe(400);
    });

    it('has no status filter', async () => {
      const res = await get(fx.accounts, '/reports/CLIENT_BILLING', {
        status: 'ACTIVE',
      });
      expect(res.status).toBe(400);
    });
  });

  describe('Expenses', () => {
    const key = (c: Cells) => `${c.month}|${c.category}`;
    const thisMonth = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      year: 'numeric',
    }).format(toDbDate(monthStart));
    const lastMonth = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      year: 'numeric',
    }).format(toDbDate(lastMonthStart));
    const both = { from: lastMonthStart, to: today };

    it('Accounts: expenses by month and category, rejected and archived left out', async () => {
      const body = await report(fx.accounts, 'EXPENSES', both);
      expect(body.title).toBe('Expenses');
      expect(body.columns.map((c) => c.label)).toEqual([
        'Month',
        'Category',
        'Expenses',
        'Approved',
        'Pending',
        'Total',
      ]);
      const rows = rowsOf(body, key);
      // Newest month first, then the category list's order (Travel before Food).
      expect(body.items.map((r) => `${r.cells[0]}|${r.cells[1]}`)).toEqual([
        `${thisMonth}|Travel`,
        `${thisMonth}|Food`,
        `${lastMonth}|Travel`,
      ]);
      expect(rows[`${thisMonth}|Travel`]).toMatchObject({
        expenses: 2,
        approved: 10_000,
        pending: 2_500,
        total: 12_500,
      });
      // The recruiter's expense is the Owner's and Accounts' to see.
      expect(rows[`${thisMonth}|Food`]).toMatchObject({
        expenses: 2,
        approved: 4_111,
        pending: 0,
        total: 4_111,
      });
      expect(rows[`${lastMonth}|Travel`]).toMatchObject({
        expenses: 1,
        approved: 7_000,
        total: 7_000,
      });
      expect(totalsOf(body)).toMatchObject({
        month: 'Total',
        category: null,
        expenses: 5,
        approved: 21_111,
        pending: 2_500,
        total: 23_611,
      });
    });

    it('the window decides the months: the default is this month so far', async () => {
      const body = await report(fx.accounts, 'EXPENSES');
      expect(body.items.map((r) => r.cells[0])).toEqual([thisMonth, thisMonth]);
      expect(body.from).toBe(monthStart);
      expect(totalsOf(body).total).toBe(12_500 + 4_111);
    });

    it('Manager: their own and their direct reports, not the recruiter', async () => {
      const body = await report(fx.manager, 'EXPENSES', both);
      const rows = rowsOf(body, key);
      expect(rows[`${thisMonth}|Food`]).toMatchObject({
        expenses: 1,
        approved: 3_000,
      });
      expect(rows[`${thisMonth}|Travel`]).toMatchObject({ expenses: 2 });
      expect(totalsOf(body).total).toBe(12_500 + 3_000 + 7_000);
    });

    it('filters by category and refuses an unknown one with a sentence', async () => {
      const travel = await report(fx.accounts, 'EXPENSES', {
        ...both,
        status: 'TRAVEL',
      });
      expect(travel.items.map((r) => r.cells[1])).toEqual(['Travel', 'Travel']);
      const bad = await get(fx.accounts, '/reports/EXPENSES', {
        status: 'PENDING',
      });
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).toContain('Choose a valid category.');
      const searched = await report(fx.accounts, 'EXPENSES', {
        ...both,
        q: `${run} food`,
      });
      expect(searched.items.map((r) => r.cells[1])).toEqual(['Food']);
      expect(totalsOf(searched).total).toBe(4_111);
    });

    it('pages with totals over every row', async () => {
      const all = await report(fx.accounts, 'EXPENSES', both);
      const first = await report(fx.accounts, 'EXPENSES', {
        ...both,
        pageSize: 2,
      });
      const second = await report(fx.accounts, 'EXPENSES', {
        ...both,
        pageSize: 2,
        page: 2,
      });
      expect(first.total).toBe(3);
      expect(first.totals).toEqual(all.totals);
      expect([...first.items, ...second.items]).toEqual(all.items);
    });
  });

  describe('Who may open them', () => {
    it('a TL and a Recruiter are refused both, Accounts is refused the recruitment ones', async () => {
      for (const user of [fx.tl, fx.recruiter]) {
        for (const kind of ['CLIENT_BILLING', 'EXPENSES'] as const) {
          expect((await get(user, `/reports/${kind}`)).status).toBe(403);
          expect((await get(user, `/reports/${kind}/export`)).status).toBe(403);
        }
      }
      for (const kind of ['RECRUITER', 'TEAM', 'CLIENT', 'JOB', 'VENDOR']) {
        expect((await get(fx.accounts, `/reports/${kind}`)).status).toBe(403);
        expect((await get(fx.accounts, `/reports/${kind}/export`)).status).toBe(
          403,
        );
      }
    });
  });

  describe('CSV export', () => {
    function parse(text: string) {
      return text
        .replace(/^﻿/, '')
        .trimEnd()
        .split('\r\n')
        .map((line) => line.split(','));
    }

    const cases: [string, ReportKind][] = [
      ['accounts', 'CLIENT_BILLING'],
      ['accounts', 'EXPENSES'],
      ['manager', 'CLIENT_BILLING'],
      ['manager', 'EXPENSES'],
      ['boss', 'CLIENT_BILLING'],
      ['boss', 'EXPENSES'],
    ];

    it.each(cases)(
      '%s: the %s CSV equals the report on screen, cell for cell, money in rupees',
      async (who, kind) => {
        const user = fx[who as 'accounts' | 'manager' | 'boss'];
        const extra = { from: lastMonthStart, to: today, pageSize: 100 };
        const screen = await report(user, kind, extra);
        const res = await get(user, `/reports/${kind}/export`, {
          from: lastMonthStart,
          to: today,
        });
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain(
          `${kind === 'EXPENSES' ? 'expenses' : 'client-billing'}-${screen.from}-to-${screen.to}.csv`,
        );
        expect(res.text.startsWith('﻿')).toBe(true);

        // What the screen shows for a cell: money as rupees, the rest as it is.
        const shown = (cells: (string | number | null)[]) =>
          cells.map((cell, i) =>
            cell === null
              ? ''
              : screen.columns[i].format === 'MONEY'
                ? rupeesText(cell as number)
                : String(cell),
          );
        const [header, ...rest] = parse(res.text);
        expect(header).toEqual(screen.columns.map((c) => c.label));
        expect(rest.slice(0, -1)).toEqual(
          screen.items.map((row) => shown(row.cells)),
        );
        expect(rest.at(-1)).toEqual(shown(screen.totals));
        expect(rest.length).toBe(screen.total + 1);
      },
    );

    it('writes 236000 paise as 2360.00 and a total past the 32-bit range exactly', async () => {
      const res = await get(fx.accounts, '/reports/CLIENT_BILLING/export');
      expect(res.text).toContain(`${name('Beta')},CLI-`);
      expect(res.text).toContain(',2360.00,2360.00,0.00,0.00\r\n');
      expect(res.text).toContain(',40000000.00,15000000.00,0.00,25000000.00');
    });

    it('rejects paging params and a bad window', async () => {
      expect(
        (await get(fx.accounts, '/reports/EXPENSES/export', { page: 1 }))
          .status,
      ).toBe(400);
      expect(
        (
          await get(fx.accounts, '/reports/CLIENT_BILLING/export', {
            from: '2026-10-10',
            to: '2026-10-01',
          })
        ).status,
      ).toBe(400);
    });
  });
});
