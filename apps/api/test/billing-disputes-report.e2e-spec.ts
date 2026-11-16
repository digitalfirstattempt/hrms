import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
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

type List = {
  total: number;
  contestedPaise: number;
  creditedPaise: number;
  debitedPaise: number;
  upheldPaise: number;
};
type Dispute = { id: string; noteNumber: string | null };
type Cells = Record<string, string | number | null>;

// T-1170 (F-176, D-530): billing disputes in the reports and in the accounting export, equal to `GET /billing-disputes`.
describe('Billing disputes report and export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  const today = indiaDay(new Date());
  const lastMonthDay = addDays(monthStartOf(today), -1);
  const lastMonthStart = monthStartOf(lastMonthDay);

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;
  let a: { id: string; name: string };
  let b: { id: string; name: string };
  const notes: Record<string, string> = {};

  const send = (
    method: 'get' | 'post',
    cookie: string,
    path: string,
    body: object = {},
    query: Record<string, string> = {},
  ) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    req.set('Cookie', cookie).query(query);
    return method === 'post'
      ? req.set('X-Requested-With', 'fetch').send(body)
      : req;
  };

  async function client(label: string, managerId: string, prefix = '') {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${prefix}Deepa Disputes ${run} ${label}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function invoice(owner: { id: string; name: string }) {
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(addDays(today, -40)),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -40)),
        dueDate: toDbDate(addDays(today, -10)),
        subtotalPaise: 100_000,
        gstRatePercent: 18,
        cgstPaise: 25_000,
        sgstPaise: 25_000,
        igstPaise: 0,
        totalPaise: 150_000,
        status: 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  /** A dispute of `contested` paise resolved the way `outcome` says; a CREDIT or DEBIT raises its note. */
  async function dispute(
    owner: { id: string; name: string },
    key: string,
    contested: number,
    outcome?: 'CREDIT' | 'DEBIT' | 'NO_CHANGE' | 'WITHDRAW' | 'OPEN',
    noteTaxable?: number,
  ) {
    const invoiceId = await invoice(owner);
    const made = (
      await send('post', cookies.accounts, '/billing-disputes', {
        invoiceId,
        kind: 'DISPUTE',
        reason: 'DAYS',
        amountPaise: contested,
        description: `Deepa ${key}`,
      })
    ).body as Dispute;
    if (outcome === 'WITHDRAW') {
      await send(
        'post',
        cookies.accounts,
        `/billing-disputes/${made.id}/withdraw`,
        {
          note: 'Client took it back.',
        },
      ).expect(200);
    } else if (outcome && outcome !== 'OPEN') {
      await send(
        'post',
        cookies.accounts,
        `/billing-disputes/${made.id}/propose`,
        {
          outcome,
          amountPaise: noteTaxable,
          note: 'Agreed on a call.',
        },
      ).expect(200);
      const approved = await send(
        'post',
        cookies.boss,
        `/billing-disputes/${made.id}/approve`,
      );
      expect(approved.status).toBe(200);
      const body = approved.body as Dispute;
      if (body.noteNumber) notes[key] = body.noteNumber;
    }
    return made.id;
  }

  const window = (from: string, to: string) => ({ q: run, from, to });
  const everything = window(lastMonthStart, today);

  async function report(
    cookie: string,
    query: Record<string, string> = everything,
  ) {
    const res = await send(
      'get',
      cookie,
      '/reports/BILLING_DISPUTES',
      {},
      query,
    );
    expect(res.status).toBe(200);
    const body = res.body as ReportResponse;
    const cellsOf = (cells: (string | number | null)[]): Cells =>
      Object.fromEntries(body.columns.map((c, i) => [c.key, cells[i]]));
    return {
      body,
      rows: body.items.map((r) => cellsOf(r.cells)),
      totals: cellsOf(body.totals),
    };
  }

  const list = async (cookie: string) =>
    (await send('get', cookie, '/billing-disputes', {}, { q: run }))
      .body as List;

  /** Rows of an export file as `{ header: cell }`, for the clients of this run only. */
  function exportRows(csv: string) {
    const [head, ...lines] = csv.replace('﻿', '').trim().split('\r\n');
    const keys = head.split(',');
    return lines
      .map((line) => line.split(','))
      .map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i]])))
      .filter((row) => Object.values(row).some((v) => v?.includes(run)));
  }
  const paise = (rupees: string | undefined) =>
    Math.round(Number(rupees ?? '0') * 100);
  const sum = (rows: Record<string, string>[], key: string) =>
    rows.reduce((n, r) => n + paise(r[key]), 0);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
    // A client whose name starts with "=" proves the export guards a formula.
    a = await client('A', manager.id, '=');
    b = await client('B', otherManager.id);
    await dispute(a, 'a-credit', 20_000, 'CREDIT', 10_000);
    await dispute(a, 'a-debit', 5_000, 'DEBIT', 4_000);
    await dispute(a, 'a-upheld', 7_000, 'NO_CHANGE');
    await dispute(a, 'a-open', 3_000, 'OPEN');
    await dispute(a, 'a-withdrawn', 9_000, 'WITHDRAW');
    const old = await dispute(a, 'a-old', 6_000, 'CREDIT', 5_000);
    await dispute(b, 'b-credit', 8_000, 'CREDIT', 2_000);
    // The "old" dispute was recorded last month.
    await prisma.billingDispute.update({
      where: { id: old },
      data: { createdAt: indiaDayStart(addDays(lastMonthStart, 3)) },
    });
  });

  afterAll(async () => {
    const mine = { invoiceId: { in: invoiceIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.billingDisputeChange.deleteMany({ where: { dispute: mine } });
    await prisma.billingDispute.deleteMany({ where: mine });
    await prisma.invoiceNote.deleteMany({ where: mine });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('the report', () => {
    it('totals equal GET /billing-disputes and the rows add up to the totals', async () => {
      const { rows, totals, body } = await report(cookies.boss);
      const listed = await list(cookies.boss);
      expect(listed).toMatchObject({
        total: 7,
        contestedPaise: 49_000,
        creditedPaise: 17_000,
        debitedPaise: 4_000,
        upheldPaise: 7_000,
      });
      expect(totals).toMatchObject({
        client: 'Total',
        disputes: 6,
        contested: listed.contestedPaise,
        credited: listed.creditedPaise,
        debited: listed.debitedPaise,
        upheld: listed.upheldPaise,
      });
      expect(body.total).toBe(3);
      for (const key of ['contested', 'credited', 'debited', 'upheld']) {
        expect(rows.reduce((n, r) => n + Number(r[key]), 0)).toBe(
          Number(totals[key]),
        );
      }
      expect(rows.reduce((n, r) => n + Number(r.disputes), 0)).toBe(6);
    });

    it('groups by client and month and lists the notes the disputes raised', async () => {
      const { rows } = await report(cookies.boss);
      const thisMonth = rows.find(
        (r) => r.client === a.name && r.disputes === 4,
      );
      expect(thisMonth).toMatchObject({
        contested: 35_000,
        credited: 10_000,
        debited: 4_000,
        upheld: 7_000,
      });
      expect(String(thisMonth?.notes)).toContain(notes['a-credit']);
      expect(String(thisMonth?.notes)).toContain(notes['a-debit']);
      const old = rows.find((r) => r.client === a.name && r.disputes === 1);
      expect(old).toMatchObject({ contested: 6_000, credited: 5_000 });
      expect(old?.notes).toBe(notes['a-old']);
      expect(old?.month).not.toBe(thisMonth?.month);
      const mine = rows.find((r) => r.client === b.name);
      expect(mine).toMatchObject({ contested: 8_000, credited: 2_000 });
    });

    it('files credited and debited by the month of the note as well as the month recorded', async () => {
      const { rows, totals } = await report(cookies.boss);
      // The "old" dispute was recorded last month, its note is dated today.
      const old = rows.find((r) => r.client === a.name && r.disputes === 1);
      expect(old).toMatchObject({ credited: 5_000, creditedByNote: 0 });
      const thisMonth = rows.find(
        (r) => r.client === a.name && r.disputes === 4,
      );
      expect(thisMonth).toMatchObject({
        creditedByNote: 15_000,
        debitedByNote: 4_000,
      });
      const noteDated = await prisma.invoiceNote.findMany({
        where: { invoiceId: { in: invoiceIds } },
        select: { kind: true, subtotalPaise: true },
      });
      const of = (kind: string) =>
        noteDated
          .filter((n) => n.kind === kind)
          .reduce((n, r) => n + r.subtotalPaise, 0);
      expect(Number(totals.creditedByNote)).toBe(of('CREDIT'));
      expect(Number(totals.debitedByNote)).toBe(of('DEBIT'));
      expect(rows.reduce((n, r) => n + Number(r.creditedByNote), 0)).toBe(
        Number(totals.creditedByNote),
      );
      const last = await report(
        cookies.boss,
        window(lastMonthStart, lastMonthDay),
      );
      expect(Number(last.totals.creditedByNote)).toBe(0);
    });

    it('filters by month: last month holds the old dispute only, this month the rest', async () => {
      const last = await report(
        cookies.boss,
        window(lastMonthStart, lastMonthDay),
      );
      expect(last.rows).toHaveLength(1);
      expect(last.totals).toMatchObject({
        disputes: 1,
        contested: 6_000,
        credited: 5_000,
      });
      const now = await report(
        cookies.boss,
        window(monthStartOf(today), today),
      );
      expect(now.rows).toHaveLength(2);
      expect(now.totals).toMatchObject({
        disputes: 5,
        contested: 43_000,
        credited: 12_000,
      });
    });

    it('follows data scope: a Manager reads their own clients, Accounts every one', async () => {
      const own = await report(cookies.manager);
      expect(own.rows.map((r) => r.client)).toEqual([a.name, a.name]);
      expect(own.totals).toMatchObject({ disputes: 5, contested: 41_000 });
      const theirs = await report(cookies.otherManager);
      expect(theirs.rows.map((r) => r.client)).toEqual([b.name]);
      const all = await report(cookies.accounts);
      expect(all.totals).toMatchObject({ disputes: 6, contested: 49_000 });
      // The list agrees with the report for each of them.
      expect((await list(cookies.manager)).contestedPaise).toBe(41_000);
      expect((await list(cookies.otherManager)).contestedPaise).toBe(8_000);
    });

    it('files a dispute by its India month: 19:00 UTC on 31 October is 1 November', async () => {
      const tag = randomUUID().slice(0, 8);
      const edge = await prisma.client.create({
        data: {
          approvalStatus: 'APPROVED',
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Edge ${tag}`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
      clientIds.push(edge.id);
      const id = await dispute(edge, 'edge', 4_000, 'OPEN');
      await prisma.billingDispute.update({
        where: { id },
        data: { createdAt: new Date('2026-10-31T19:00:00Z') },
      });
      const day = (from: string, to: string) => ({ q: tag, from, to });
      const november = await report(
        cookies.boss,
        day('2026-11-01', '2026-11-01'),
      );
      expect(november.rows).toHaveLength(1);
      expect(november.rows[0]).toMatchObject({
        month: 'November 2026',
        disputes: 1,
        contested: 4_000,
      });
      expect(november.totals).toMatchObject({ disputes: 1, contested: 4_000 });
      const october = await report(
        cookies.boss,
        day('2026-10-31', '2026-10-31'),
      );
      expect(october.rows).toHaveLength(0);
      expect(october.totals).toMatchObject({ disputes: 0, contested: 0 });
      // The export uses the same instants.
      const exported = (from: string, to: string) =>
        send(
          'get',
          cookies.boss,
          '/invoices/accounting-export',
          {},
          {
            kind: 'DISPUTES',
            target: 'TALLY',
            from,
            to,
          },
        );
      const inRange = (await exported('2026-11-01', '2026-11-01')).text;
      expect(inRange).toContain(edge.name);
      expect(inRange).toContain('01-11-2026');
      expect((await exported('2026-10-31', '2026-10-31')).text).not.toContain(
        edge.name,
      );
    });

    it('shows an empty page and zero totals when nothing matches', async () => {
      const none = await report(cookies.boss, {
        q: `nothing-${run}`,
        from: lastMonthStart,
        to: today,
      });
      expect(none.rows).toHaveLength(0);
      expect(none.body.total).toBe(0);
      expect(none.totals).toMatchObject({
        disputes: 0,
        contested: 0,
        credited: 0,
      });
    });

    it('pages in the database and counts every group', async () => {
      const page = await send(
        'get',
        cookies.boss,
        '/reports/BILLING_DISPUTES',
        {},
        {
          ...everything,
          pageSize: '2',
          page: '2',
        },
      );
      const body = page.body as ReportResponse;
      expect(body.total).toBe(3);
      expect(body.items).toHaveLength(1);
      expect(body.totals[3]).toBe(6);
    });

    it('refuses a Team Lead and a Recruiter', async () => {
      for (const role of ['tl', 'recruiter'] as const) {
        await send(
          'get',
          cookies[role],
          '/reports/BILLING_DISPUTES',
          {},
          everything,
        ).expect(403);
      }
    });

    it('its CSV holds the same rows as the screen', async () => {
      const res = await send(
        'get',
        cookies.accounts,
        '/reports/BILLING_DISPUTES/export',
        {},
        everything,
      );
      expect(res.status).toBe(200);
      const lines = res.text.replace('﻿', '').trim().split('\r\n');
      const { body } = await report(cookies.accounts);
      // header, the page's rows and the totals row
      expect(lines).toHaveLength(body.total + 2);
      expect(res.text).toContain(notes['a-credit']);
      expect(res.text).toContain("'=Deepa Disputes");
    });
  });

  describe('the accounting export', () => {
    const exportOf = (cookie: string, target = 'TALLY') =>
      send(
        'get',
        cookie,
        '/invoices/accounting-export',
        {},
        {
          kind: 'DISPUTES',
          target,
          from: lastMonthStart,
          to: today,
        },
      );

    it('lists each dispute with its note and its columns add up to GET /billing-disputes', async () => {
      const res = await exportOf(cookies.boss);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toContain(
        `disputes-tally-${lastMonthStart}-to-${today}.csv`,
      );
      const rows = exportRows(res.text);
      const listed = await list(cookies.boss);
      // Seven were recorded, the withdrawn one is left out.
      expect(rows).toHaveLength(6);
      expect(sum(rows, 'Contested Taxable Value')).toBe(listed.contestedPaise);
      expect(sum(rows, 'Credited Taxable Value')).toBe(listed.creditedPaise);
      expect(sum(rows, 'Debited Taxable Value')).toBe(listed.debitedPaise);
      expect(sum(rows, 'Upheld Taxable Value')).toBe(listed.upheldPaise);
      const credit = rows.find(
        (r) => r['Note Voucher Number'] === notes['a-credit'],
      );
      expect(credit).toMatchObject({
        'Note Voucher Type': 'Credit note',
        'Dispute Type': 'Dispute',
        'Credited Taxable Value': '100.00',
        'Contested Taxable Value': '200.00',
      });
      // A client name that starts with "=" is written as text.
      expect(credit?.['Party Ledger Name']?.startsWith("'=")).toBe(true);
      const [d, m, y] = (credit?.['Voucher Date'] ?? '').split('-');
      expect(`${y}-${m}-${d}`).toBe(today);
      expect(rows.some((r) => r.Status === 'Upheld')).toBe(true);
    });

    it('lays out Zoho Books columns and keeps the same figures', async () => {
      const rows = exportRows((await exportOf(cookies.accounts, 'ZOHO')).text);
      expect(rows).toHaveLength(6);
      expect(sum(rows, 'Credited Amount')).toBe(17_000);
      expect(
        rows.find((r) => r['Note Number'] === notes['a-debit']),
      ).toMatchObject({ 'Note Type': 'Debit note', 'Debited Amount': '40.00' });
    });

    it('is for the Owner and Accounts only', async () => {
      for (const role of [
        'manager',
        'otherManager',
        'tl',
        'recruiter',
      ] as const) {
        expect((await exportOf(cookies[role])).status).toBe(403);
      }
    });

    it('keeps its range and kind rules', async () => {
      const bad = await send(
        'get',
        cookies.boss,
        '/invoices/accounting-export',
        {},
        {
          kind: 'DISPUTES',
          target: 'TALLY',
          from: today,
          to: addDays(today, -1),
        },
      );
      expect(bad.status).toBe(400);
    });
  });
});
