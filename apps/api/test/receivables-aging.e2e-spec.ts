import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { AGING_BUCKETS, ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering, noteNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Aging = {
  items: {
    client: { id: string; name: string };
    invoiceCount: number;
    bucketPaise: number[];
    outstandingPaise: number;
  }[];
  total: number;
  buckets: { key: string; invoiceCount: number; outstandingPaise: number }[];
  outstandingPaise: number;
};

// T-860 (F-127, D-158): unpaid invoices by age in 0-30, 31-60, 61-90 and 90+ day buckets.
describe('Receivables aging (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const today = indiaDay(new Date());
  const BIG = 2_000_000_000;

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
  let own: { id: string; name: string };
  let other: { id: string; name: string };

  const get = (cookie: string, query: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/invoices/receivables-aging${query}`)
      .set('Cookie', cookie);

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  /** An issued invoice of `total` paise dated `ageDays` days ago with `settled` paise settled. */
  async function invoice(
    owner: { id: string; name: string },
    ageDays: number,
    total: number,
    settled = 0,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const date = addDays(today, -ageDays);
    const half = Math.floor(total / 4);
    const created = await prisma.invoice.create({
      select: { id: true },
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(addDays(date, 30)),
        subtotalPaise: total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: total,
        settledPaise: settled,
        status,
        createdById: boss.id,
      },
    });
    return created.id;
  }

  async function debit(invoiceId: string, total: number, paid = false) {
    await prisma.invoiceNote.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...noteNumbering('DEBIT', today),
        invoiceId,
        kind: 'DEBIT',
        reason: 'CORRECTION',
        noteDate: toDbDate(today),
        description: 'Deepa',
        subtotalPaise: total,
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: total,
        createdById: boss.id,
        ...(paid ? { paidAt: new Date(), paidById: boss.id } : {}),
      },
    });
  }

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
    own = await client(manager.id);
    other = await client(otherManager.id);
    // Edges: day 0, 30 | 31, 60 | 61, 90 | 91.
    await invoice(own, 0, 1_000);
    await invoice(own, 30, 2_000, 500);
    await invoice(own, 31, 4_000);
    await invoice(own, 60, 8_000);
    await invoice(own, 61, 16_000);
    await invoice(own, 90, 32_000);
    await invoice(own, 91, 64_000);
    await invoice(own, 400, 128_000, 28_000);
    // Never counted: paid in full, void.
    await invoice(own, 45, 9_999, 9_999);
    await invoice(own, 45, 7_777, 0, 'VOID');
    await invoice(other, 10, BIG);
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceNote.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('puts each unpaid invoice in the bucket of its age, edges included (Owner, Accounts)', async () => {
    for (const cookie of [cookies.boss, cookies.accounts]) {
      const res = await get(cookie, `?clientId=${own.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Aging;
      expect(body.buckets.map((b) => b.key)).toEqual(
        AGING_BUCKETS.map((b) => b.key),
      );
      expect(body.buckets.map((b) => b.outstandingPaise)).toEqual([
        1_000 + 1_500,
        4_000 + 8_000,
        16_000 + 32_000,
        64_000 + 100_000,
      ]);
      expect(body.buckets.map((b) => b.invoiceCount)).toEqual([2, 2, 2, 2]);
      expect(body.total).toBe(1);
      expect(body.items[0]).toMatchObject({
        client: { id: own.id, name: own.name },
        invoiceCount: 8,
        bucketPaise: [2_500, 12_000, 48_000, 164_000],
        outstandingPaise: 226_500,
      });
      expect(body.outstandingPaise).toBe(226_500);
    }
  });

  it('counts an unpaid debit note, also on a paid invoice, and not a paid one or one on a void invoice (D-972)', async () => {
    const mine = await client(manager.id);
    const open = await invoice(mine, 5, 1_000);
    const paidInvoice = await invoice(mine, 40, 2_000, 2_000);
    const voided = await invoice(mine, 40, 4_000, 0, 'VOID');
    await debit(open, 300);
    await debit(paidInvoice, 700);
    await debit(paidInvoice, 50, true);
    await debit(voided, 9_000);
    const res = await get(cookies.boss, `?clientId=${mine.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Aging;
    expect(body.buckets.map((b) => b.outstandingPaise)).toEqual([
      1_300, 700, 0, 0,
    ]);
    expect(body.items[0]).toMatchObject({
      invoiceCount: 2,
      outstandingPaise: 2_000,
    });
    const detail = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(`/api/v1/invoices/${id}`)
          .set('Cookie', cookies.boss)
      ).body as { debitOwedPaise: number };
    expect((await detail(open)).debitOwedPaise).toBe(300);
    expect((await detail(paidInvoice)).debitOwedPaise).toBe(700);
    expect((await detail(voided)).debitOwedPaise).toBe(0);
  });

  it('sums more than an Int and sorts clients by outstanding, largest first', async () => {
    const res = await get(cookies.boss, `?q=Deepa Textiles`);
    const body = res.body as Aging;
    const ids = body.items.map((i) => i.client.id);
    expect(ids.indexOf(other.id)).toBeLessThan(ids.indexOf(own.id));
    const big = body.items.find((i) => i.client.id === other.id);
    expect(big?.outstandingPaise).toBe(BIG);
  });

  it('shows a Manager only their own clients, and searches by name', async () => {
    const res = await get(cookies.manager, '');
    const ids = (res.body as Aging).items.map((i) => i.client.id);
    expect(ids).toContain(own.id);
    expect(ids).not.toContain(other.id);
    const none = await get(cookies.otherManager, `?clientId=${own.id}`);
    expect((none.body as Aging).total).toBe(0);
    const search = await get(cookies.boss, `?q=${other.name.toUpperCase()}`);
    expect((search.body as Aging).items.map((i) => i.client.id)).toEqual([
      other.id,
    ]);
  });

  it('pages the clients while the bucket totals cover every match', async () => {
    const res = await get(cookies.boss, `?q=Deepa Textiles&pageSize=1`);
    const body = res.body as Aging;
    expect(body.items).toHaveLength(1);
    expect(body.total).toBeGreaterThanOrEqual(2);
    expect(body.buckets[0]?.outstandingPaise).toBeGreaterThanOrEqual(
      BIG + 2_500,
    );
    const past = await get(cookies.boss, `?q=Deepa Textiles&page=9999`);
    expect((past.body as Aging).items).toEqual([]);
  });

  it('refuses a TL and a Recruiter (403) and a bad client id (400)', async () => {
    expect((await get(cookies.tl, '')).status).toBe(403);
    expect((await get(cookies.recruiter, '')).status).toBe(403);
    expect((await get(cookies.boss, '?clientId=nope')).status).toBe(400);
  });
});
