import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { backdatedDays, invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const TOTAL = 1_000_000;

/** Receipts and payments: list filters, search spellings, null optionals and the 404s the main specs leave. */
describe('Payments and receipts coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());
  // 2012 receipts, 2013 invoices, 2014 payments are taken; 2017 is this file's.
  const pastDay = backdatedDays(2017);

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function newClient(owner = manager, name?: string): Promise<string> {
    const client = await prisma.client.create({
      data: {
        agencyId,
        name: name ?? `Deepa Traders ${randomUUID().slice(0, 8)}`,
        managerId: owner.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client.id;
  }

  async function newInvoice(clientId: string): Promise<string> {
    const invoiceDate = pastDay();
    const row = await prisma.invoice.create({
      data: {
        agencyId,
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
        status: 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
    return row.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Payments Coverage' },
      select: { id: true },
    });
    agencyId = agency.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    otherManager = await createDeepa('MANAGER', boss.id, { agencyId });
    accounts = await createDeepa('ACCOUNTS', manager.id, { agencyId });
    tl = await createDeepa('TL', manager.id, { agencyId });
    recruiter = await createDeepa('RECRUITER', tl.id, { agencyId });
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    const own = { clientId: { in: clientIds } };
    await prisma.paymentReversal.deleteMany({
      where: { payment: { invoice: own } },
    });
    await prisma.payment.deleteMany({ where: { invoice: own } });
    await prisma.receipt.deleteMany({ where: own });
    await prisma.invoice.deleteMany({ where: own });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  const receiptBody = (clientId: string, amountPaise: number, extra = {}) => ({
    clientId,
    amountPaise,
    receivedOn: TODAY,
    method: 'BANK_TRANSFER',
    ...extra,
  });

  describe('receipts list', () => {
    it('filters by day range, text, code spellings, balance and voided', async () => {
      const name = `Deepa Receipts ${randomUUID().slice(0, 8)}`;
      const clientId = await newClient(manager, name);
      const open = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 50_000, { reference: 'UTR-LIST-1' }),
        ).expect(201)
      ).body;
      const earlier = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 70_000, {
            receivedOn: addDays(TODAY, -3),
            reference: 'UTR-LIST-2',
          }),
        ).expect(201)
      ).body;
      const gone = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 90_000, { reference: 'UTR-LIST-3' }),
        ).expect(201)
      ).body;
      await post(c.accounts, `/receipts/${gone.id}/void`, {
        reason: 'Entered twice.',
      }).expect(200);

      const ids = async (qs: string, as = c.boss) =>
        (
          (await get(as, `/receipts?clientId=${clientId}&${qs}`).expect(200))
            .body.items as { id: string }[]
        )
          .map((i) => i.id)
          .sort();
      expect(await ids('')).toEqual([earlier.id, open.id].sort());
      expect(await ids(`from=${addDays(TODAY, -1)}`)).toEqual([open.id]);
      expect(await ids(`to=${addDays(TODAY, -1)}`)).toEqual([earlier.id]);
      expect(await ids('q=UTR-LIST-2')).toEqual([earlier.id]);
      expect(await ids(`q=${encodeURIComponent(name.toUpperCase())}`)).toEqual(
        [earlier.id, open.id].sort(),
      );
      expect(await ids(`q=RCT-${String(open.code).padStart(4, '0')}`)).toEqual([
        open.id,
      ]);
      expect(await ids(`q=rct ${open.code}`)).toEqual([open.id]);
      expect(await ids(`q=${earlier.code}`)).toEqual([earlier.id]);
      expect(await ids('includeVoided=true')).toEqual(
        [earlier.id, open.id, gone.id].sort(),
      );
      expect(await ids('includeVoided=false')).toEqual(
        [earlier.id, open.id].sort(),
      );
      expect(await ids('unallocated=true')).toEqual(
        [earlier.id, open.id].sort(),
      );
      // A Manager of another client sees nothing of these.
      expect(await ids('', c.otherManager)).toEqual([]);
      await get(c.boss, '/receipts?unallocated=maybe').expect(400);
      await get(c.boss, '/receipts?from=yesterday').expect(400);
    });

    it('answers 403 to TL and Recruiter and 404 for an id outside the scope or unknown', async () => {
      const clientId = await newClient();
      const receipt = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 10_000),
        ).expect(201)
      ).body;
      for (const role of ['tl', 'recruiter']) {
        await get(c[role]!, '/receipts').expect(403);
        await get(c[role]!, `/receipts/${receipt.id}`).expect(403);
        await post(c[role]!, `/receipts/${receipt.id}/void`, {
          reason: 'No.',
        }).expect(403);
      }
      // A Manager may read but not write.
      await get(c.manager, `/receipts/${receipt.id}`).expect(200);
      await post(c.manager, `/receipts/${receipt.id}/void`, {
        reason: 'No.',
      }).expect(403);
      await get(c.otherManager, `/receipts/${receipt.id}`).expect(404);
      const unknown = randomUUID();
      await get(c.boss, `/receipts/${unknown}`).expect(404);
      await post(c.accounts, `/receipts/${unknown}/void`, {
        reason: 'None.',
      }).expect(404);
      await post(c.accounts, `/receipts/${unknown}/allocate`, {
        allocations: [{ invoiceId: randomUUID(), amountPaise: 1000 }],
      }).expect(404);
    });
  });

  describe('receipt writes', () => {
    it('stores a missing reference and notes as null, with and without allocations', async () => {
      const clientId = await newClient();
      const invoiceId = await newInvoice(clientId);
      const plain = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 20_000),
        ).expect(201)
      ).body;
      expect(plain.reference).toBeNull();
      const allocated = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 30_000, {
            allocations: [{ invoiceId, amountPaise: 30_000 }],
          }),
        ).expect(201)
      ).body;
      expect(allocated.allocatedPaise).toBe(30_000);
      const payments = await prisma.payment.findMany({
        where: { receiptId: allocated.id },
        select: { reference: true, amountPaise: true, recordedById: true },
      });
      expect(payments).toEqual([
        { reference: null, amountPaise: 30_000, recordedById: accounts.id },
      ]);
      // Allocate the plain receipt later: the payment copies the receipt's null reference.
      const res = await post(c.accounts, `/receipts/${plain.id}/allocate`, {
        allocations: [{ invoiceId, amountPaise: 20_000 }],
      }).expect(200);
      expect(res.body.unallocatedPaise).toBe(0);
      const invoice = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: { settledPaise: true },
      });
      expect(invoice.settledPaise).toBe(50_000);
    });

    it("refuses an allocation to an invoice that is unknown, listed twice or another client's", async () => {
      const clientId = await newClient();
      const otherClientId = await newClient();
      const mine = await newInvoice(clientId);
      const theirs = await newInvoice(otherClientId);
      const receipt = (
        await post(
          c.accounts,
          '/receipts',
          receiptBody(clientId, 40_000),
        ).expect(201)
      ).body;
      await post(c.accounts, `/receipts/${receipt.id}/allocate`, {
        allocations: [{ invoiceId: randomUUID(), amountPaise: 1000 }],
      }).expect(404);
      await post(c.accounts, `/receipts/${receipt.id}/allocate`, {
        allocations: [
          { invoiceId: mine, amountPaise: 1000 },
          { invoiceId: mine, amountPaise: 1000 },
        ],
      }).expect(400);
      const wrongClient = await post(
        c.accounts,
        `/receipts/${receipt.id}/allocate`,
        { allocations: [{ invoiceId: theirs, amountPaise: 1000 }] },
      ).expect(400);
      expect(wrongClient.body.message).toContain('different client');
      await post(c.accounts, `/receipts/${receipt.id}/allocate`, {
        allocations: [],
      }).expect(400);
      const after = await prisma.receipt.findUniqueOrThrow({
        where: { id: receipt.id },
        select: { allocatedPaise: true },
      });
      expect(after.allocatedPaise).toBe(0);
      // Allocating a voided receipt is a 409.
      await post(c.accounts, `/receipts/${receipt.id}/void`, {
        reason: 'Wrong client.',
      }).expect(200);
      await post(c.accounts, `/receipts/${receipt.id}/allocate`, {
        allocations: [{ invoiceId: mine, amountPaise: 1000 }],
      }).expect(409);
      await post(c.accounts, `/receipts/${receipt.id}/void`, {
        reason: 'Again.',
      }).expect(409);
    });
  });

  describe('payments list', () => {
    it('filters by client and searches by INV, PMT and bare codes', async () => {
      const clientId = await newClient();
      const other = await newClient();
      const invoiceId = await newInvoice(clientId);
      const otherInvoice = await newInvoice(other);
      const pay = (invoice: string) =>
        post(c.accounts, '/payments', {
          invoiceId: invoice,
          amountPaise: 25_000,
          receivedOn: TODAY,
          method: 'UPI',
        }).expect(201);
      const mine = (await pay(invoiceId)).body;
      const theirs = (await pay(otherInvoice)).body;
      const invoice = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: { code: true },
      });
      const list = async (qs: string, as = c.boss) =>
        (
          (await get(as, `/payments?${qs}`).expect(200)).body.items as {
            id: string;
          }[]
        )
          .map((i) => i.id)
          .sort();
      expect(await list(`clientId=${clientId}`)).toEqual([mine.id]);
      expect(await list(`clientId=${other}`)).toEqual([theirs.id]);
      expect(await list(`clientId=${clientId}`, c.otherManager)).toEqual([]);
      expect(
        await list(
          `clientId=${clientId}&q=PMT-${String(mine.code).padStart(4, '0')}`,
        ),
      ).toEqual([mine.id]);
      expect(
        await list(
          `clientId=${clientId}&q=INV-${String(invoice.code).padStart(4, '0')}`,
        ),
      ).toEqual([mine.id]);
      // PMT never matches an invoice code, INV never a payment code.
      expect(
        await list(`clientId=${clientId}&q=PMT ${invoice.code + 100_000_000}`),
      ).toEqual([]);
      expect(await list(`clientId=${clientId}&q=${mine.code}`)).toContain(
        mine.id,
      );
      await post(c.accounts, `/payments/${mine.id}/reverse`, {
        reason: 'Bounced.',
      }).expect(200);
      expect(await list(`clientId=${clientId}`)).toEqual([]);
      expect(await list(`clientId=${clientId}&includeReversed=true`)).toEqual([
        mine.id,
      ]);
      expect(await list(`clientId=${clientId}&includeReversed=false`)).toEqual(
        [],
      );
      await get(c.boss, '/payments?includeReversed=sometimes').expect(400);
      await get(c.tl, '/payments').expect(403);
      await get(c.recruiter, '/payments').expect(403);
      await post(c.manager, '/payments', {
        invoiceId,
        amountPaise: 1000,
        receivedOn: TODAY,
        method: 'UPI',
      }).expect(403);
    });
  });
});
