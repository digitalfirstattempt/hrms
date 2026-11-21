import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  sentenceDay,
  toDbDate,
} from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { backdatedDays, invoiceNumbering } from './invoice-fixture.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** Same state code (27) as the company's GSTIN: CGST + SGST. */
const GSTIN_SAME_STATE = '27BBBBB1111B1Z5';
/** A ₹36,000 fee plus 18% GST is ₹42,480. */
const FEE = 3_600_000;
const TOTAL = 4_248_000;

type Invoice = {
  id: string;
  code: number;
  number: string;
  client: { id: string; name: string };
  totalPaise: number;
  settledPaise: number;
  receivedPaise: number;
  tdsPaise: number;
  outstandingPaise: number;
  standing: string;
  status: string;
};

type Payment = {
  id: string;
  code: number;
  invoice: { id: string; outstandingPaise: number; totalPaise: number };
  amountPaise: number;
  tdsPaise: number;
  receivedOn: string;
  method: string;
  reference: string | null;
  recordedBy: { id: string };
  reversed: { reason: string; reversedBy: { id: string } } | null;
};

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-502 (D-039): client payments against invoices and the outstanding amount.
describe('Payments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const vendorIds: string[] = [];
  const TODAY = indiaDay(new Date());
  /** Backdated invoice dates, in a financial year of this file's own (D-097; see `backdatedDays`). */
  const pastDay = backdatedDays(2014);

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let otherManager: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'accounts' | 'otherManager' | 'tl' | 'recruiter',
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

  /** Raises an invoice for one new joined candidate of a new client: ₹36,000 + GST = ₹42,480. */
  async function invoiceFor(
    options: {
      managerId?: string;
      dueDate?: string;
      invoiceDate?: string;
    } = {},
  ): Promise<Invoice> {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: GSTIN_SAME_STATE,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: FEE,
        billingDays: 0,
        managerId: options.managerId ?? manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(addDays(TODAY, -5)),
        createdById: manager.id,
      },
      select: { id: true },
    });
    const res = await post(cookies.accounts, '/invoices', {
      clientId: client.id,
      joiningIds: [joining.id],
      ...(options.invoiceDate ? { invoiceDate: options.invoiceDate } : {}),
      ...(options.dueDate ? { dueDate: options.dueDate } : {}),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Invoice).totalPaise).toBe(TOTAL);
    return res.body as Invoice;
  }

  const record = (cookie: string, invoiceId: string, extra: object = {}) =>
    post(cookie, '/payments', {
      invoiceId,
      amountPaise: 1_000_000,
      receivedOn: TODAY,
      method: 'BANK_TRANSFER',
      ...extra,
    });

  /** Records as Accounts and returns the payment, failing with the body when it is not a 201. */
  async function recorded(
    invoiceId: string,
    extra: object = {},
  ): Promise<Payment> {
    const res = await record(cookies.accounts, invoiceId, extra);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Payment;
  }

  async function invoice(id: string, cookie = cookies.accounts) {
    return (await get(cookie, `/invoices/${id}`).expect(200)).body as Invoice;
  }

  /** The invoice's stored settled amount must always equal its live payments' cash plus TDS. */
  async function expectConsistent(id: string) {
    const sum = await prisma.payment.aggregate({
      where: { invoiceId: id, archivedAt: null },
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

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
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
    await prisma.vendorPayoutPayment.deleteMany({
      where: { payout: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorPayoutAdjustment.deleteMany({
      where: { payout: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    const mine = { invoice: { clientId: { in: clientIds } } };
    await prisma.paymentReversal.deleteMany({ where: { payment: mine } });
    await prisma.payment.deleteMany({ where: mine });
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.invoiceVoid.deleteMany({ where: mine });
    await prisma.invoiceLine.deleteMany({ where: mine });
    await prisma.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /payments', () => {
    it("updates the invoice's outstanding amount and standing with each partial payment (201)", async () => {
      const inv = await invoiceFor();
      expect(inv).toMatchObject({
        outstandingPaise: TOTAL,
        settledPaise: 0,
        standing: 'OPEN',
      });

      const first = await recorded(inv.id, {
        amountPaise: 1_000_000,
        reference: '  UTR 123  ',
        notes: '',
      });
      expect(first).toMatchObject({
        amountPaise: 1_000_000,
        tdsPaise: 0,
        receivedOn: TODAY,
        method: 'BANK_TRANSFER',
        reference: 'UTR 123',
        recordedBy: { id: accounts.id },
        reversed: null,
        invoice: { id: inv.id, totalPaise: TOTAL, outstandingPaise: 3_248_000 },
      });
      expect(first.code).toBeGreaterThan(0);
      expect(await invoice(inv.id)).toMatchObject({
        settledPaise: 1_000_000,
        receivedPaise: 1_000_000,
        tdsPaise: 0,
        outstandingPaise: 3_248_000,
        standing: 'PART_PAID',
      });

      // Cash 2,000,000 and TDS 248,000 settle 2,248,000 of the 3,248,000 still due.
      await recorded(inv.id, {
        amountPaise: 2_000_000,
        tdsPaise: 248_000,
        method: 'CHEQUE',
      });
      expect(await invoice(inv.id)).toMatchObject({
        settledPaise: 3_248_000,
        receivedPaise: 3_000_000,
        tdsPaise: 248_000,
        outstandingPaise: 1_000_000,
        standing: 'PART_PAID',
      });

      await recorded(inv.id, { amountPaise: 1_000_000, method: 'UPI' });
      expect(await invoice(inv.id)).toMatchObject({
        settledPaise: TOTAL,
        receivedPaise: 4_000_000,
        tdsPaise: 248_000,
        outstandingPaise: 0,
        standing: 'PAID',
      });
      await expectConsistent(inv.id);
    });

    it('counts TDS towards settling but not as cash received', async () => {
      const inv = await invoiceFor();
      await recorded(inv.id, { amountPaise: 3_823_200, tdsPaise: 424_800 });
      expect(await invoice(inv.id)).toMatchObject({
        receivedPaise: 3_823_200,
        tdsPaise: 424_800,
        outstandingPaise: 0,
        standing: 'PAID',
      });
      const list = await get(
        cookies.accounts,
        `/payments?invoiceId=${inv.id}`,
      ).expect(200);
      expect(list.body).toMatchObject({
        total: 1,
        totalAmountPaise: 3_823_200,
        totalTdsPaise: 424_800,
      });
    });

    it('stays overdue after a part payment when the due date has passed, and is paid once settled', async () => {
      const inv = await invoiceFor({
        invoiceDate: pastDay(),
        dueDate: addDays(TODAY, -10),
      });
      expect(inv.standing).toBe('OVERDUE');
      await recorded(inv.id, { amountPaise: 1_000_000 });
      expect((await invoice(inv.id)).standing).toBe('OVERDUE');
      await recorded(inv.id, { amountPaise: 3_248_000 });
      expect((await invoice(inv.id)).standing).toBe('PAID');
    });

    it('refuses more than is still due, naming the amount and writing nothing (400)', async () => {
      const inv = await invoiceFor();
      await recorded(inv.id, { amountPaise: 4_000_000 });
      const res = await record(cookies.accounts, inv.id, {
        amountPaise: 300_000,
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `This is more than the ₹2,480 still due on ${inv.number}. The payment and TDS together can be at most that.`,
      );
      // TDS counts too: ₹2,000 cash and ₹480.01 TDS is one paisa over.
      const tds = await record(cookies.accounts, inv.id, {
        amountPaise: 200_000,
        tdsPaise: 48_001,
      });
      expect(tds.status).toBe(400);
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(
        1,
      );
      await expectConsistent(inv.id);
      // The exact balance is fine.
      await recorded(inv.id, { amountPaise: 200_000, tdsPaise: 48_000 });
      expect((await invoice(inv.id)).outstandingPaise).toBe(0);
    });

    it('says an invoice that is paid in full is paid (400)', async () => {
      const inv = await invoiceFor();
      await recorded(inv.id, { amountPaise: TOTAL });
      const res = await record(cookies.accounts, inv.id, { amountPaise: 100 });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(`${inv.number} is already paid in full.`);
    });

    it('lets only one of two payments at once win the last of the balance (201 and 400)', async () => {
      const inv = await invoiceFor();
      const results = await Promise.all([
        record(cookies.accounts, inv.id, { amountPaise: 3_000_000 }),
        record(cookies.boss, inv.id, { amountPaise: 3_000_000 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect((await invoice(inv.id)).settledPaise).toBe(3_000_000);
      await expectConsistent(inv.id);
    });

    it('lets two payments at once both land when together they fit (201 and 201)', async () => {
      const inv = await invoiceFor();
      const results = await Promise.all([
        record(cookies.accounts, inv.id, { amountPaise: 2_124_000 }),
        record(cookies.boss, inv.id, { amountPaise: 2_124_000 }),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(await invoice(inv.id)).toMatchObject({
        outstandingPaise: 0,
        standing: 'PAID',
      });
      await expectConsistent(inv.id);
    });

    it('refuses a void invoice (409), and a payment blocks voiding it until it is reversed', async () => {
      const voided = await invoiceFor();
      await post(cookies.accounts, `/invoices/${voided.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const res = await record(cookies.accounts, voided.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toContain('is void');

      const inv = await invoiceFor();
      const payment = await recorded(inv.id);
      const blocked = await post(cookies.accounts, `/invoices/${inv.id}/void`, {
        reason: 'Wrong fee.',
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.message).toBe(
        'Payments are recorded against this invoice. Reverse them before voiding it.',
      );
      await post(cookies.accounts, `/payments/${payment.id}/reverse`, {
        reason: 'Recorded in error.',
      }).expect(200);
      await post(cookies.accounts, `/invoices/${inv.id}/void`, {
        reason: 'Wrong fee.',
      }).expect(200);
    });

    it('does not let a payment and a void both win at once', async () => {
      const inv = await invoiceFor();
      const results = await Promise.all([
        record(cookies.accounts, inv.id),
        post(cookies.boss, `/invoices/${inv.id}/void`, { reason: 'Race.' }),
      ]);
      const [payment, voided] = results.map((r) => r.status);
      // Either the payment landed and the void is refused, or the void landed and the payment is.
      expect([payment, voided]).toSatisfy(
        (pair: number[]) =>
          (pair[0] === 201 && pair[1] === 409) ||
          (pair[0] === 409 && pair[1] === 200),
      );
      await expectConsistent(inv.id);
    });

    it('validates the body (400) and 404s an unknown invoice', async () => {
      const inv = await invoiceFor();
      const status = async (extra: object) =>
        (await record(cookies.accounts, inv.id, extra)).status;
      expect(await status({ amountPaise: 0 })).toBe(400);
      expect(await status({ amountPaise: -5 })).toBe(400);
      expect(await status({ amountPaise: 10.5 })).toBe(400);
      expect(await status({ amountPaise: 'lots' })).toBe(400);
      expect(await status({ tdsPaise: -1 })).toBe(400);
      expect(await status({ method: 'BARTER' })).toBe(400);
      expect(await status({ receivedOn: '2026-02-31' })).toBe(400);
      expect(await status({ receivedOn: 'yesterday' })).toBe(400);
      expect(await status({ receivedOn: addDays(TODAY, 1) })).toBe(400);
      expect(await status({ reference: 'x'.repeat(101) })).toBe(400);
      expect(await status({ recordedById: boss.id })).toBe(400);
      expect(
        await post(cookies.accounts, '/payments', {
          amountPaise: 100,
          receivedOn: TODAY,
          method: 'CASH',
        }),
      ).toMatchObject({ status: 400 });
      expect(
        await post(cookies.accounts, '/payments', {
          invoiceId: 'nope',
          amountPaise: 100,
          receivedOn: TODAY,
          method: 'CASH',
        }),
      ).toMatchObject({ status: 400 });
      const missing = await record(cookies.accounts, randomUUID());
      expect(missing.status).toBe(404);
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(
        0,
      );
    });

    it('rejects a future date with a clear sentence (400)', async () => {
      const inv = await invoiceFor();
      const res = await record(cookies.accounts, inv.id, {
        receivedOn: addDays(TODAY, 1),
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "The date received can't be in the future.",
      );
    });

    it("rejects a date before the invoice date (400) and allows the invoice's own day", async () => {
      const invoiceDate = pastDay();
      const inv = await invoiceFor({ invoiceDate });
      const res = await record(cookies.accounts, inv.id, {
        receivedOn: addDays(invoiceDate, -1),
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `The date received can't be before the invoice date (${sentenceDay(invoiceDate)}).`,
      );
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(
        0,
      );
      await recorded(inv.id, { receivedOn: invoiceDate });
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(
        1,
      );
    });

    it('is for the Owner and Accounts only: Manager, TL and Recruiter get 403', async () => {
      const inv = await invoiceFor();
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await record(cookies[who], inv.id).expect(403);
      }
      await record(cookies.boss, inv.id).expect(201);
      expect(await prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(
        1,
      );
    });
  });

  describe('POST /payments/:id/reverse', () => {
    it('takes the payment off the invoice, hides it from the list and keeps an audit row (200)', async () => {
      const inv = await invoiceFor();
      const keep = await recorded(inv.id, { amountPaise: 1_000_000 });
      const wrong = await recorded(inv.id, {
        amountPaise: 2_000_000,
        tdsPaise: 100_000,
      });
      expect((await invoice(inv.id)).outstandingPaise).toBe(1_148_000);

      const res = await post(cookies.boss, `/payments/${wrong.id}/reverse`, {
        reason: '  Cheque bounced.  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        id: wrong.id,
        reversed: { reason: 'Cheque bounced.', reversedBy: { id: boss.id } },
        invoice: { outstandingPaise: 3_248_000 },
      });
      expect(await invoice(inv.id)).toMatchObject({
        settledPaise: 1_000_000,
        receivedPaise: 1_000_000,
        tdsPaise: 0,
        outstandingPaise: 3_248_000,
        standing: 'PART_PAID',
      });
      const audit = await prisma.paymentReversal.findUniqueOrThrow({
        where: { paymentId: wrong.id },
      });
      expect(audit.reversedById).toBe(boss.id);

      const live = await get(
        cookies.accounts,
        `/payments?invoiceId=${inv.id}`,
      ).expect(200);
      expect((live.body.items as Payment[]).map((p) => p.id)).toEqual([
        keep.id,
      ]);
      const all = await get(
        cookies.accounts,
        `/payments?invoiceId=${inv.id}&includeReversed=true`,
      ).expect(200);
      expect(all.body.total).toBe(2);
      // Totals never count the reversed one, even when it is listed.
      expect(all.body).toMatchObject({
        totalAmountPaise: 1_000_000,
        totalTdsPaise: 0,
      });
      // The room it freed can be paid again.
      await recorded(inv.id, { amountPaise: 3_248_000 });
      expect((await invoice(inv.id)).standing).toBe('PAID');
      await expectConsistent(inv.id);
    });

    it('answers 409 when it is already reversed, also for two reversals at once', async () => {
      const inv = await invoiceFor();
      const a = await recorded(inv.id, { amountPaise: 1_000_000 });
      await post(cookies.accounts, `/payments/${a.id}/reverse`, {
        reason: 'Wrong invoice.',
      }).expect(200);
      const again = await post(cookies.boss, `/payments/${a.id}/reverse`, {
        reason: 'Again.',
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This payment is already reversed.');

      const b = await recorded(inv.id, { amountPaise: 1_000_000 });
      const race = await Promise.all([
        post(cookies.accounts, `/payments/${b.id}/reverse`, { reason: 'One.' }),
        post(cookies.boss, `/payments/${b.id}/reverse`, { reason: 'Two.' }),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.paymentReversal.count({ where: { paymentId: b.id } }),
      ).toBe(1);
      expect((await invoice(inv.id)).settledPaise).toBe(0);
      await expectConsistent(inv.id);
    });

    it('needs a reason (400) and is for the Owner and Accounts only (403)', async () => {
      const inv = await invoiceFor();
      const p = await recorded(inv.id);
      for (const body of [
        {},
        { reason: '' },
        { reason: '  ' },
        { reason: 'x'.repeat(501) },
      ]) {
        await post(cookies.accounts, `/payments/${p.id}/reverse`, body).expect(
          400,
        );
      }
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await post(cookies[who], `/payments/${p.id}/reverse`, {
          reason: 'No.',
        }).expect(403);
      }
      expect((await invoice(inv.id)).settledPaise).toBe(1_000_000);
    });

    it('404s an unknown payment', async () => {
      await post(cookies.accounts, `/payments/${randomUUID()}/reverse`, {
        reason: 'Nope.',
      }).expect(404);
    });
  });

  describe('GET /payments and GET /payments/:id', () => {
    it('lists latest first with the totals of every match, filters by method and date, and searches', async () => {
      const inv = await invoiceFor({ invoiceDate: pastDay() });
      const old = await recorded(inv.id, {
        amountPaise: 500_000,
        receivedOn: addDays(TODAY, -3),
        method: 'CASH',
        reference: `CASH-${inv.code}`,
      });
      const recent = await recorded(inv.id, {
        amountPaise: 700_000,
        tdsPaise: 70_000,
        method: 'UPI',
        reference: `UPI-${inv.code}`,
      });
      const res = await get(
        cookies.accounts,
        `/payments?invoiceId=${inv.id}&pageSize=1`,
      ).expect(200);
      expect(res.body).toMatchObject({
        total: 2,
        pageSize: 1,
        totalAmountPaise: 1_200_000,
        totalTdsPaise: 70_000,
      });
      expect((res.body.items as Payment[])[0]!.id).toBe(recent.id);

      const ids = async (query: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/payments?invoiceId=${inv.id}&${query}`,
            ).expect(200)
          ).body.items as Payment[]
        ).map((p) => p.id);
      expect(await ids('method=CASH')).toEqual([old.id]);
      expect(await ids(`to=${addDays(TODAY, -1)}`)).toEqual([old.id]);
      expect(await ids(`from=${TODAY}`)).toEqual([recent.id]);
      expect(await ids(`q=UPI-${inv.code}`)).toEqual([recent.id]);
      expect(await ids(`q=PMT-${old.code}`)).toEqual([old.id]);
      expect(await ids(`q=${encodeURIComponent(inv.number)}`)).toEqual([
        recent.id,
        old.id,
      ]);
      expect(await ids(`q=${encodeURIComponent(inv.client.name)}`)).toEqual([
        recent.id,
        old.id,
      ]);
    });

    it("limits a Manager to their own clients' payments; out of scope is 404", async () => {
      const own = await invoiceFor({ managerId: manager.id });
      const theirs = await invoiceFor({ managerId: otherManager.id });
      const ownPayment = await recorded(own.id);
      const theirPayment = await recorded(theirs.id);
      const list = await get(cookies.manager, '/payments?pageSize=100').expect(
        200,
      );
      const ids = (list.body.items as Payment[]).map((p) => p.id);
      expect(ids).toContain(ownPayment.id);
      expect(ids).not.toContain(theirPayment.id);
      await get(cookies.manager, `/payments/${ownPayment.id}`).expect(200);
      await get(cookies.manager, `/payments/${theirPayment.id}`).expect(404);
      await get(cookies.boss, `/payments/${theirPayment.id}`).expect(200);
      await get(cookies.accounts, `/payments/${theirPayment.id}`).expect(200);
      // A Manager cannot record or reverse, even on their own client.
      await record(cookies.manager, own.id).expect(403);
      await get(cookies.tl, '/payments').expect(403);
      await get(cookies.recruiter, `/payments/${ownPayment.id}`).expect(403);
    });

    it('404s an unknown payment, 400s a bad id and bad filters', async () => {
      await get(cookies.accounts, `/payments/${randomUUID()}`).expect(404);
      await get(cookies.accounts, '/payments/not-a-uuid').expect(400);
      await get(cookies.accounts, '/payments?method=BARTER').expect(400);
      await get(cookies.accounts, '/payments?from=2026-02-31').expect(400);
      await get(cookies.accounts, '/payments?includeReversed=maybe').expect(
        400,
      );
      await get(cookies.accounts, '/payments?pageSize=1000').expect(400);
    });
  });

  describe('outstanding amounts on GET /invoices', () => {
    it('filters by standing and by outstanding, and totals what is still owed', async () => {
      const open = await invoiceFor();
      const part = await invoiceFor();
      await recorded(part.id, { amountPaise: 1_000_000 });
      const paid = await invoiceFor();
      await recorded(paid.id, { amountPaise: TOTAL });
      const overdue = await invoiceFor({
        invoiceDate: pastDay(),
        dueDate: addDays(TODAY, -10),
      });
      const all = [open, part, paid, overdue];
      const mine = new Set(all.map((i) => i.id));
      const ofStanding = async (standing: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/invoices?standing=${standing}&pageSize=100`,
            ).expect(200)
          ).body.items as Invoice[]
        )
          .map((i) => i.id)
          .filter((id) => mine.has(id));
      expect(await ofStanding('OPEN')).toEqual([open.id]);
      expect(await ofStanding('PART_PAID')).toEqual([part.id]);
      expect(await ofStanding('PAID')).toEqual([paid.id]);
      expect(await ofStanding('OVERDUE')).toEqual([overdue.id]);

      const owing = (
        (
          await get(
            cookies.accounts,
            '/invoices?outstanding=true&pageSize=100',
          ).expect(200)
        ).body.items as Invoice[]
      )
        .map((i) => i.id)
        .filter((id) => mine.has(id))
        .sort();
      expect(owing).toEqual([open.id, part.id, overdue.id].sort());

      // One client's invoices: only the part-paid one is short of its total.
      const byClient = await get(
        cookies.accounts,
        `/invoices?clientId=${part.client.id}`,
      ).expect(200);
      expect(byClient.body).toMatchObject({
        invoicedPaise: TOTAL,
        outstandingPaise: TOTAL - 1_000_000,
      });
      const paidClient = await get(
        cookies.accounts,
        `/invoices?clientId=${paid.client.id}`,
      ).expect(200);
      expect(paidClient.body).toMatchObject({
        invoicedPaise: TOTAL,
        outstandingPaise: 0,
      });
    });

    it('adds list totals past what a 32-bit number holds', async () => {
      const inv = await invoiceFor();
      // Two more invoices for the same client, written straight to the database: ₹2 crore each,
      // so the sum is past the 32-bit limit that one invoice total can reach (D-038).
      const base = await prisma.invoice.findUniqueOrThrow({
        where: { id: inv.id },
        select: {
          clientId: true,
          clientName: true,
          clientGstin: true,
          companyGstin: true,
          interState: true,
          invoiceDate: true,
          dueDate: true,
          gstRatePercent: true,
          createdById: true,
        },
      });
      const big = {
        ...base,
        subtotalPaise: 1_694_915_254,
        cgstPaise: 152_542_373,
        sgstPaise: 152_542_373,
        igstPaise: 0,
        totalPaise: 2_000_000_000,
        settledPaise: 0,
      };
      await prisma.invoice.createMany({
        data: [big, big].map((row) => ({
          ...row,
          agencyId: BOOTSTRAP_AGENCY_ID,
          ...invoiceNumbering(row.invoiceDate),
        })),
      });
      const res = await get(
        cookies.accounts,
        `/invoices?clientId=${inv.client.id}`,
      ).expect(200);
      expect(res.body.invoicedPaise).toBe(2 * 2_000_000_000 + TOTAL);
      expect(res.body.outstandingPaise).toBe(2 * 2_000_000_000 + TOTAL);
    });
  });

  // T-778 (D-103): the pending amount split into client outstanding and vendor payouts due.
  describe('GET /payments/overview', () => {
    type Overview = {
      clientOutstandingPaise: number;
      clientReceivedPaise: number;
      vendorPayoutsDuePaise: number;
      totalPendingPaise: number;
    };
    const overview = async (cookie: string) =>
      (await get(cookie, '/payments/overview').expect(200)).body as Overview;

    /** A payout in `status` for a new placement of `vendorId` (a joined candidate of a new client). */
    async function payoutFor(
      vendorId: string,
      amountPaise: number,
      status: 'DUE' | 'CANCELLED' = 'DUE',
    ) {
      const client = await prisma.client.create({
        data: {
          approvalStatus: 'APPROVED',
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const candidate = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${randomUUID().slice(0, 8)}`,
          phone: randomPhone(),
          ownerId: recruiter.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: manager.id,
        },
        select: { id: true },
      });
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: recruiter.id,
          stage: 'JOINED',
        },
        select: { id: true },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate: toDbDate(addDays(TODAY, -5)),
          createdById: manager.id,
        },
        select: { id: true },
      });
      await prisma.vendorPayout.create({
        data: {
          vendorId,
          joiningId: joining.id,
          kind: 'FLAT',
          flatPaise: amountPaise,
          amountPaise,
          dueOn: toDbDate(addDays(TODAY, 10)),
          status,
          ...(status === 'CANCELLED' ? { cancelledReason: 'Left early.' } : {}),
        },
      });
    }

    async function vendorOf(ownerId: string) {
      const vendor = await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      vendorIds.push(vendor.id);
      return vendor.id;
    }

    it('splits what is pending, and each part equals its own tab total (Manager scope)', async () => {
      const before = await overview(cookies.manager);

      // A client owes 3,248,000 after a part payment; one payout of 700,000 is due, one cancelled and one of another manager's vendor do not count.
      const inv = await invoiceFor();
      await recorded(inv.id, { amountPaise: 1_000_000 });
      const vendorId = await vendorOf(manager.id);
      await payoutFor(vendorId, 700_000);
      await payoutFor(vendorId, 300_000, 'CANCELLED');
      await payoutFor(await vendorOf(otherManager.id), 450_000);

      const after = await overview(cookies.manager);
      expect(after).toMatchObject({
        clientOutstandingPaise: before.clientOutstandingPaise + 3_248_000,
        clientReceivedPaise: before.clientReceivedPaise + 1_000_000,
        vendorPayoutsDuePaise: before.vendorPayoutsDuePaise + 700_000,
        totalPendingPaise: before.totalPendingPaise + 3_948_000,
      });
      expect(after.totalPendingPaise).toBe(
        after.clientOutstandingPaise + after.vendorPayoutsDuePaise,
      );

      // Each part is the total its own tab reads.
      const owing = await get(
        cookies.manager,
        '/invoices?outstanding=true',
      ).expect(200);
      expect(owing.body.outstandingPaise).toBe(after.clientOutstandingPaise);
      const payouts = await get(cookies.manager, '/vendor-payouts').expect(200);
      expect(payouts.body.totals.duePaise).toBe(after.vendorPayoutsDuePaise);

      // Settling the invoice in full takes it out of the client part; the vendor part stays.
      await recorded(inv.id, { amountPaise: 3_248_000 });
      expect(await overview(cookies.manager)).toMatchObject({
        clientOutstandingPaise: before.clientOutstandingPaise,
        clientReceivedPaise: before.clientReceivedPaise + 4_248_000,
        vendorPayoutsDuePaise: before.vendorPayoutsDuePaise + 700_000,
        totalPendingPaise:
          before.clientOutstandingPaise +
          before.vendorPayoutsDuePaise +
          700_000,
      });
    });

    it('shows another Manager only their own clients and vendors', async () => {
      const mine = await overview(cookies.otherManager);
      const inv = await invoiceFor({ managerId: otherManager.id });
      await payoutFor(await vendorOf(otherManager.id), 125_000);
      const after = await overview(cookies.otherManager);
      expect(after.clientOutstandingPaise).toBe(
        mine.clientOutstandingPaise + inv.outstandingPaise,
      );
      // The payout's client belongs to the first manager, but the vendor is this one's: it is theirs by vendor, not by client.
      expect(after.vendorPayoutsDuePaise).toBe(
        mine.vendorPayoutsDuePaise + 125_000,
      );
    });

    it('gives the Owner and Accounts every client and vendor, the same figures, and adds up (200)', async () => {
      const [owner, acc] = [
        await overview(cookies.boss),
        await overview(cookies.accounts),
      ];
      const mgr = await overview(cookies.manager);
      for (const view of [owner, acc]) {
        expect(view.clientOutstandingPaise).toBeGreaterThanOrEqual(
          mgr.clientOutstandingPaise,
        );
        expect(view.vendorPayoutsDuePaise).toBeGreaterThanOrEqual(
          mgr.vendorPayoutsDuePaise,
        );
        expect(view.totalPendingPaise).toBe(
          view.clientOutstandingPaise + view.vendorPayoutsDuePaise,
        );
      }
    });

    // T-2314: each client card's count and amount equal the invoice list filtered by the same standing.
    it('matches the invoice list per standing, for every role that reads it', async () => {
      const cards = [
        ['OPEN', 'clientPendingCount', 'clientPendingPaise', 'outstandingPaise'],
        ['PART_PAID', 'clientPartialCount', 'clientPartialPaise', 'outstandingPaise'],
        ['PAID', 'clientPaidCount', 'clientPaidPaise', 'invoicedPaise'],
        ['OVERDUE', 'clientOverdueCount', 'clientOverduePaise', 'outstandingPaise'],
      ] as const;
      for (const cookie of [cookies.boss, cookies.accounts, cookies.manager]) {
        const view = (await get(cookie, '/payments/overview').expect(200))
          .body as Record<string, number>;
        for (const [standing, count, paise, total] of cards) {
          const list = (
            await get(cookie, `/invoices?standing=${standing}&pageSize=1`).expect(200)
          ).body;
          expect(view[count]).toBe(list.total);
          expect(view[paise]).toBe(list[total]);
        }
      }
    });

    it('is 403 for a TL and a Recruiter, and needs a session (401)', async () => {
      await get(cookies.tl, '/payments/overview').expect(403);
      await get(cookies.recruiter, '/payments/overview').expect(403);
      await http().get('/api/v1/payments/overview').expect(401);
    });
  });
});
