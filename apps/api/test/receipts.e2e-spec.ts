import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { backdatedDays, invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const TOTAL = 1_000_000;

type Receipt = {
  id: string;
  code: number;
  client: { id: string };
  amountPaise: number;
  allocatedPaise: number;
  unallocatedPaise: number;
  voided: { reason: string; voidedBy: { id: string } } | null;
};

type Payment = {
  id: string;
  amountPaise: number;
  tdsPaise: number;
  receipt: { id: string; code: number };
  invoice: { id: string; outstandingPaise: number };
  reversed: { reason: string } | null;
};

// T-859 (F-126, D-243): receipts allocated to invoices of one client, and the unallocated balance.
describe('Receipts and allocations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());
  const pastDay = backdatedDays(2012);

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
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

  async function newClient(managerId = manager.id): Promise<string> {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client.id;
  }

  /** An issued invoice of ₹10,000 for a client, written straight to the database. */
  async function newInvoice(
    clientId: string,
    options: { status?: 'ISSUED' | 'VOID'; invoiceDate?: string } = {},
  ): Promise<string> {
    const invoiceDate = options.invoiceDate ?? pastDay();
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(invoiceDate),
        clientId,
        clientName: 'Deepa Traders',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(invoiceDate),
        dueDate: toDbDate(addDays(TODAY, 30)),
        subtotalPaise: TOTAL - 2 * 76_271,
        gstRatePercent: 18,
        cgstPaise: 76_271,
        sgstPaise: 76_271,
        igstPaise: 0,
        totalPaise: TOTAL,
        status: options.status ?? 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
    return row.id;
  }

  const receiptBody = (clientId: string, amountPaise: number, extra = {}) => ({
    clientId,
    amountPaise,
    receivedOn: TODAY,
    method: 'BANK_TRANSFER',
    reference: 'UTR 42',
    ...extra,
  });

  async function newReceipt(
    clientId: string,
    amountPaise: number,
    extra = {},
  ): Promise<Receipt> {
    const res = await post(
      cookies.accounts,
      '/receipts',
      receiptBody(clientId, amountPaise, extra),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Receipt;
  }

  const allocate = (
    receiptId: string,
    allocations: {
      invoiceId: string;
      amountPaise: number;
      tdsPaise?: number;
    }[],
    cookie = cookies.accounts,
  ) => post(cookie, `/receipts/${receiptId}/allocate`, { allocations });

  /** Stored totals must equal the live allocations: the receipt's, and each invoice's settled amount. */
  async function expectConsistent(receiptId: string, invoiceIds: string[]) {
    const live = { archivedAt: null };
    const byReceipt = await prisma.payment.aggregate({
      where: { receiptId, ...live },
      _sum: { amountPaise: true },
    });
    const receipt = await prisma.receipt.findUniqueOrThrow({
      where: { id: receiptId },
      select: { allocatedPaise: true, amountPaise: true },
    });
    expect(receipt.allocatedPaise).toBe(byReceipt._sum.amountPaise ?? 0);
    expect(receipt.allocatedPaise).toBeLessThanOrEqual(receipt.amountPaise);
    for (const id of invoiceIds) {
      const sum = await prisma.payment.aggregate({
        where: { invoiceId: id, ...live },
        _sum: { amountPaise: true, tdsPaise: true },
      });
      const row = await prisma.invoice.findUniqueOrThrow({
        where: { id },
        select: { settledPaise: true, totalPaise: true },
      });
      expect(row.settledPaise).toBe(
        (sum._sum.amountPaise ?? 0) + (sum._sum.tdsPaise ?? 0),
      );
      expect(row.settledPaise).toBeLessThanOrEqual(row.totalPaise);
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
  });

  afterAll(async () => {
    const mine = { invoice: { clientId: { in: clientIds } } };
    await prisma.paymentReversal.deleteMany({ where: { payment: mine } });
    await prisma.payment.deleteMany({ where: mine });
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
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

  it('records a receipt with nothing allocated: the whole amount is unallocated', async () => {
    const clientId = await newClient();
    const receipt = await newReceipt(clientId, 700_000);
    expect(receipt).toMatchObject({
      amountPaise: 700_000,
      allocatedPaise: 0,
      unallocatedPaise: 700_000,
      voided: null,
    });
    const listed = await get(
      cookies.accounts,
      `/receipts?clientId=${clientId}&unallocated=true`,
    ).expect(200);
    expect(listed.body.items.map((r: Receipt) => r.id)).toEqual([receipt.id]);
    expect(listed.body.totalUnallocatedPaise).toBe(700_000);
  });

  it('allocates one receipt across several invoices, and the rest later', async () => {
    const clientId = await newClient();
    const [a, b, c] = [
      await newInvoice(clientId),
      await newInvoice(clientId),
      await newInvoice(clientId),
    ] as [string, string, string];
    const created = await post(
      cookies.accounts,
      '/receipts',
      receiptBody(clientId, 1_500_000, {
        allocations: [
          { invoiceId: a, amountPaise: 1_000_000 },
          { invoiceId: b, amountPaise: 300_000, tdsPaise: 50_000 },
        ],
      }),
    ).expect(201);
    const receipt = created.body as Receipt;
    expect(receipt).toMatchObject({
      allocatedPaise: 1_300_000,
      unallocatedPaise: 200_000,
    });
    const listed = await get(
      cookies.accounts,
      `/payments?receiptId=${receipt.id}`,
    ).expect(200);
    expect(listed.body.total).toBe(2);
    expect(listed.body.items[0].receipt.id).toBe(receipt.id);
    const inv = await get(cookies.accounts, `/invoices/${a}`).expect(200);
    expect(inv.body).toMatchObject({ outstandingPaise: 0, standing: 'PAID' });
    const invB = await get(cookies.accounts, `/invoices/${b}`).expect(200);
    expect(invB.body.outstandingPaise).toBe(650_000);

    // The balance is allocated later.
    const later = await allocate(receipt.id, [
      { invoiceId: c, amountPaise: 200_000 },
    ]).expect(200);
    expect(later.body).toMatchObject({
      allocatedPaise: 1_500_000,
      unallocatedPaise: 0,
    });
    await expectConsistent(receipt.id, [a, b, c]);
  });

  it('settles one invoice with several receipts', async () => {
    const clientId = await newClient();
    const inv = await newInvoice(clientId);
    const r1 = await newReceipt(clientId, 400_000);
    const r2 = await newReceipt(clientId, 900_000);
    await allocate(r1.id, [{ invoiceId: inv, amountPaise: 400_000 }]).expect(
      200,
    );
    await allocate(r2.id, [{ invoiceId: inv, amountPaise: 600_000 }]).expect(
      200,
    );
    const row = await get(cookies.accounts, `/invoices/${inv}`).expect(200);
    expect(row.body).toMatchObject({ outstandingPaise: 0, standing: 'PAID' });
    const second = await get(cookies.accounts, `/receipts/${r2.id}`).expect(
      200,
    );
    expect(second.body.unallocatedPaise).toBe(300_000);
    await expectConsistent(r1.id, [inv]);
    await expectConsistent(r2.id, [inv]);
  });

  describe('refusals', () => {
    it('refuses more than the receipt holds, and writes nothing', async () => {
      const clientId = await newClient();
      const a = await newInvoice(clientId);
      const b = await newInvoice(clientId);
      const receipt = await newReceipt(clientId, 1_200_000);
      const res = await allocate(receipt.id, [
        { invoiceId: a, amountPaise: 1_000_000 },
        { invoiceId: b, amountPaise: 300_000 },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('still unallocated');
      await expectConsistent(receipt.id, [a, b]);
      const unchanged = await get(cookies.accounts, `/receipts/${receipt.id}`);
      expect(unchanged.body.allocatedPaise).toBe(0);
    });

    it("refuses more than an invoice's open balance, TDS included, and rolls back the earlier items", async () => {
      const clientId = await newClient();
      const a = await newInvoice(clientId);
      const b = await newInvoice(clientId);
      const receipt = await newReceipt(clientId, 2_000_000);
      const res = await allocate(receipt.id, [
        { invoiceId: a, amountPaise: 500_000 },
        { invoiceId: b, amountPaise: 900_000, tdsPaise: 100_001 },
      ]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('still due on');
      const inv = await get(cookies.accounts, `/invoices/${a}`);
      expect(inv.body.settledPaise).toBe(0);
      await expectConsistent(receipt.id, [a, b]);
    });

    it("refuses another client's invoice, a void invoice and the same invoice twice", async () => {
      const clientId = await newClient();
      const other = await newClient();
      const mine = await newInvoice(clientId);
      const theirs = await newInvoice(other);
      const voided = await newInvoice(clientId, { status: 'VOID' });
      const receipt = await newReceipt(clientId, 3_000_000);
      expect(
        (await allocate(receipt.id, [{ invoiceId: theirs, amountPaise: 1 }]))
          .status,
      ).toBe(400);
      expect(
        (await allocate(receipt.id, [{ invoiceId: voided, amountPaise: 1 }]))
          .status,
      ).toBe(409);
      expect(
        (
          await allocate(receipt.id, [
            { invoiceId: mine, amountPaise: 1 },
            { invoiceId: mine, amountPaise: 1 },
          ])
        ).status,
      ).toBe(400);
      expect(
        (
          await allocate(receipt.id, [
            { invoiceId: randomUUID(), amountPaise: 1 },
          ])
        ).status,
      ).toBe(404);
      await expectConsistent(receipt.id, [mine, theirs, voided]);
    });

    it('refuses a future date, a bad amount and an unknown client', async () => {
      const clientId = await newClient();
      const future = await post(
        cookies.accounts,
        '/receipts',
        receiptBody(clientId, 100, { receivedOn: addDays(TODAY, 1) }),
      );
      expect(future.status).toBe(400);
      const zero = await post(
        cookies.accounts,
        '/receipts',
        receiptBody(clientId, 0),
      );
      expect(zero.status).toBe(400);
      const none = await post(
        cookies.accounts,
        '/receipts',
        receiptBody(randomUUID(), 100),
      );
      expect(none.status).toBe(404);
    });

    it('refuses a receipt dated before the invoice', async () => {
      const clientId = await newClient();
      const inv = await newInvoice(clientId, { invoiceDate: TODAY });
      const receipt = await newReceipt(clientId, 500_000, {
        receivedOn: addDays(TODAY, -3),
      });
      const res = await allocate(receipt.id, [
        { invoiceId: inv, amountPaise: 1 },
      ]);
      expect(res.status).toBe(400);
    });
  });

  it('never allocates more than the receipt holds when two requests race', async () => {
    const clientId = await newClient();
    const a = await newInvoice(clientId);
    const b = await newInvoice(clientId);
    const receipt = await newReceipt(clientId, 1_000_000);
    const results = await Promise.all([
      allocate(receipt.id, [{ invoiceId: a, amountPaise: 700_000 }]),
      allocate(receipt.id, [{ invoiceId: b, amountPaise: 700_000 }]),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    await expectConsistent(receipt.id, [a, b]);
    const row = await prisma.receipt.findUniqueOrThrow({
      where: { id: receipt.id },
    });
    expect(row.allocatedPaise).toBe(700_000);
  });

  it('never settles an invoice past its total when two receipts race', async () => {
    const clientId = await newClient();
    const inv = await newInvoice(clientId);
    const r1 = await newReceipt(clientId, 800_000);
    const r2 = await newReceipt(clientId, 800_000);
    const results = await Promise.all([
      allocate(r1.id, [{ invoiceId: inv, amountPaise: 800_000 }]),
      allocate(r2.id, [{ invoiceId: inv, amountPaise: 800_000 }]),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    await expectConsistent(r1.id, [inv]);
    await expectConsistent(r2.id, [inv]);
  });

  describe('reversing an allocation', () => {
    it('returns the cash to the receipt and reopens the invoice, with an audited reason', async () => {
      const clientId = await newClient();
      const a = await newInvoice(clientId);
      const b = await newInvoice(clientId);
      const receipt = await newReceipt(clientId, 1_000_000);
      await allocate(receipt.id, [
        { invoiceId: a, amountPaise: 600_000 },
      ]).expect(200);
      const payments = (
        await get(cookies.accounts, `/payments?receiptId=${receipt.id}`)
      ).body.items as Payment[];
      const reversed = await post(
        cookies.accounts,
        `/payments/${payments[0]?.id}/reverse`,
        { reason: 'Allocated to the wrong invoice.' },
      ).expect(200);
      expect((reversed.body as Payment).reversed?.reason).toBe(
        'Allocated to the wrong invoice.',
      );
      const after = await get(cookies.accounts, `/receipts/${receipt.id}`);
      expect(after.body).toMatchObject({
        allocatedPaise: 0,
        unallocatedPaise: 1_000_000,
      });
      const inv = await get(cookies.accounts, `/invoices/${a}`);
      expect(inv.body.settledPaise).toBe(0);
      // The freed cash goes to another invoice.
      await allocate(receipt.id, [
        { invoiceId: b, amountPaise: 1_000_000 },
      ]).expect(200);
      await expectConsistent(receipt.id, [a, b]);
      await post(cookies.accounts, `/payments/${payments[0]?.id}/reverse`, {
        reason: 'Again.',
      }).expect(409);
    });
  });

  describe('voiding a receipt', () => {
    it('needs a reason and no live allocation, then blocks further allocation', async () => {
      const clientId = await newClient();
      const inv = await newInvoice(clientId);
      const receipt = await newReceipt(clientId, 500_000);
      await allocate(receipt.id, [
        { invoiceId: inv, amountPaise: 100_000 },
      ]).expect(200);
      await post(cookies.accounts, `/receipts/${receipt.id}/void`, {
        reason: 'Entered twice.',
      }).expect(409);
      const payment = (
        await get(cookies.accounts, `/payments?receiptId=${receipt.id}`)
      ).body.items[0] as Payment;
      await post(cookies.accounts, `/payments/${payment.id}/reverse`, {
        reason: 'Undo.',
      }).expect(200);
      await post(cookies.accounts, `/receipts/${receipt.id}/void`, {}).expect(
        400,
      );
      const voided = await post(
        cookies.accounts,
        `/receipts/${receipt.id}/void`,
        {
          reason: 'Entered twice.',
        },
      ).expect(200);
      expect(voided.body).toMatchObject({
        unallocatedPaise: 0,
        voided: { reason: 'Entered twice.', voidedBy: { id: accounts.id } },
      });
      await allocate(receipt.id, [{ invoiceId: inv, amountPaise: 1 }]).expect(
        409,
      );
      await post(cookies.accounts, `/receipts/${receipt.id}/void`, {
        reason: 'Again.',
      }).expect(409);
      const hidden = await get(
        cookies.accounts,
        `/receipts?clientId=${clientId}`,
      );
      expect(hidden.body.items).toHaveLength(0);
      const shown = await get(
        cookies.accounts,
        `/receipts?clientId=${clientId}&includeVoided=true`,
      );
      expect(shown.body.items).toHaveLength(1);
      expect(shown.body.totalAmountPaise).toBe(0);
    });
  });

  describe('POST /payments keeps working', () => {
    it('records a receipt and one full allocation', async () => {
      const clientId = await newClient();
      const inv = await newInvoice(clientId);
      const res = await post(cookies.accounts, '/payments', {
        invoiceId: inv,
        amountPaise: 400_000,
        tdsPaise: 10_000,
        receivedOn: TODAY,
        method: 'UPI',
        reference: 'UTR 9',
      }).expect(201);
      const payment = res.body as Payment;
      const receipt = await get(
        cookies.accounts,
        `/receipts/${payment.receipt.id}`,
      ).expect(200);
      expect(receipt.body).toMatchObject({
        amountPaise: 400_000,
        allocatedPaise: 400_000,
        unallocatedPaise: 0,
        reference: 'UTR 9',
      });
      await expectConsistent(payment.receipt.id, [inv]);
    });
  });

  describe('access', () => {
    it('lets a Manager read own clients only, and never write', async () => {
      const clientId = await newClient(manager.id);
      const theirs = await newClient(otherManager.id);
      const mine = await newReceipt(clientId, 100);
      const other = await newReceipt(theirs, 100);
      const list = await get(cookies.manager, '/receipts').expect(200);
      const ids = list.body.items.map((r: Receipt) => r.id);
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(other.id);
      await get(cookies.manager, `/receipts/${mine.id}`).expect(200);
      await get(cookies.manager, `/receipts/${other.id}`).expect(404);
      await get(cookies.otherManager, `/receipts/${mine.id}`).expect(404);
      await post(
        cookies.manager,
        '/receipts',
        receiptBody(clientId, 100),
      ).expect(403);
      await allocate(
        mine.id,
        [{ invoiceId: randomUUID(), amountPaise: 1 }],
        cookies.manager,
      ).expect(403);
      await post(cookies.manager, `/receipts/${mine.id}/void`, {
        reason: 'x',
      }).expect(403);
    });

    it('refuses a Team Lead and a Recruiter, lets the Owner write', async () => {
      const clientId = await newClient();
      await get(cookies.tl, '/receipts').expect(403);
      await get(cookies.recruiter, '/receipts').expect(403);
      await post(
        cookies.recruiter,
        '/receipts',
        receiptBody(clientId, 100),
      ).expect(403);
      const res = await post(
        cookies.boss,
        '/receipts',
        receiptBody(clientId, 100),
      );
      expect(res.status).toBe(201);
    });

    it('lets Accounts record for any client', async () => {
      const theirs = await newClient(otherManager.id);
      await post(
        cookies.accounts,
        '/receipts',
        receiptBody(theirs, 100),
      ).expect(201);
    });
  });
});
