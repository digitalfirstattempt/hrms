import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role, type Stage } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  ensureCompanySettings,
} from './company-settings-fixture.js';

const PASSWORD = 'correct-horse-battery';
/** Same state code (27) as the company's GSTIN: CGST + SGST. */
const GSTIN_SAME_STATE = '27BBBBB1111B1Z5';
/** State code 29: IGST. */
const GSTIN_OTHER_STATE = '29BBBBB1111B1Z6';

type TestUser = { id: string; email: string; role: Role };

type BillableJoining = {
  joiningId: string;
  joiningDate: string;
  billableFrom: string;
  candidate: { name: string };
  client: { id: string; billingDays: number | null };
  feePaise: number | null;
  blockedReason: string | null;
};

type Invoice = {
  id: string;
  code: number;
  client: { id: string; name: string };
  clientGstin: string;
  companyGstin: string;
  interState: boolean;
  invoiceDate: string;
  dueDate: string;
  subtotalPaise: number;
  gstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  outstandingPaise: number;
  status: string;
  standing: string;
  lineCount: number;
  notes: string | null;
  lines: {
    joiningId: string;
    candidateName: string;
    requirementTitle: string;
    feePaise: number;
  }[];
  voided: { reason: string; voidedBy: { id: string } } | null;
};

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-501 (D-038): invoices raised from joinings.
describe('Invoices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'accounts' | 'otherManager' | 'tl' | 'recruiter',
    string
  >;

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  type ClientOptions = {
    gstin?: string | null;
    feePaise?: number | null;
    billingDays?: number | null;
    feeModel?: 'PER_JOINING' | 'PER_SELECTION';
    managerId?: string;
  };

  /** A client with a GSTIN in the company's state and a ₹36,000 fee unless told otherwise. */
  async function makeClient(options: ClientOptions = {}) {
    const client = await prisma.client.create({
      data: {
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: options.gstin === undefined ? GSTIN_SAME_STATE : options.gstin,
        feePaise: options.feePaise === undefined ? 3_600_000 : options.feePaise,
        billingDays:
          options.billingDays === undefined ? 0 : options.billingDays,
        feeModel: options.feeModel ?? 'PER_JOINING',
        managerId: options.managerId ?? manager.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  }

  /** A candidate placed with `client`, at `stage`, with a joining on `joiningDate`. */
  async function placement(
    client: { id: string },
    options: {
      joiningDate?: string;
      stage?: Stage;
      requirementFee?: number | null;
      title?: string;
    } = {},
  ) {
    const name = `Deepa ${randomUUID().slice(0, 8)}`;
    const candidate = await prisma.candidate.create({
      data: { name, phone: randomPhone(), ownerId: recruiter.id },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: options.title ?? `Telecaller ${randomUUID().slice(0, 8)}`,
        feePaise: options.requirementFee ?? null,
        createdById: manager.id,
      },
      select: { id: true, title: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: options.stage ?? 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(options.joiningDate ?? addDays(TODAY, -5)),
        createdById: manager.id,
      },
      select: { id: true },
    });
    return { name, title: requirement.title, joiningId: joining.id };
  }

  function raise(
    cookie: string,
    clientId: string,
    joiningIds: string[],
    extra: object = {},
  ) {
    return post(cookie, '/invoices', { clientId, joiningIds, ...extra });
  }

  /** Raises as Accounts and returns the invoice, failing with the body when it is not a 201. */
  async function raised(
    clientId: string,
    joiningIds: string[],
    extra: object = {},
  ): Promise<Invoice> {
    const res = await raise(cookies.accounts, clientId, joiningIds, extra);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Invoice;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    await ensureCompanySettings(prisma);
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
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = {
      requirement: { clientId: { in: clientIds } },
    };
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

  describe('GET /invoices/billable-joinings', () => {
    it('lists joined candidates past their billing period with the fee an invoice would bill', async () => {
      const client = await makeClient({ billingDays: 30, feePaise: 3_600_000 });
      const own = await placement(client, {
        joiningDate: addDays(TODAY, -45),
        requirementFee: 4_200_000,
      });
      const clients = await placement(client, {
        joiningDate: addDays(TODAY, -45),
      });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(res.body.total).toBe(2);
      const byId = new Map(
        (res.body.items as BillableJoining[]).map((i) => [i.joiningId, i]),
      );
      expect(byId.get(own.joiningId)).toMatchObject({
        candidate: { name: own.name },
        joiningDate: addDays(TODAY, -45),
        billableFrom: addDays(TODAY, -15),
        // The requirement's own fee wins over the client's.
        feePaise: 4_200_000,
        blockedReason: null,
        client: { id: client.id, billingDays: 30 },
      });
      expect(byId.get(clients.joiningId)).toMatchObject({
        feePaise: 3_600_000,
        blockedReason: null,
      });
    });

    it('leaves out a joining until joining date + billing days has come (India day)', async () => {
      const client = await makeClient({ billingDays: 30 });
      const onTheDay = await placement(client, {
        joiningDate: addDays(TODAY, -30),
      });
      const dayBefore = await placement(client, {
        joiningDate: addDays(TODAY, -29),
      });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (res.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([onTheDay.joiningId]);
      expect(dayBefore.joiningId).not.toBe(onTheDay.joiningId);
    });

    it('bills at once when the client has no billing days, but not before the joining date', async () => {
      const client = await makeClient({ billingDays: null });
      const joined = await placement(client, { joiningDate: TODAY });
      await placement(client, { joiningDate: addDays(TODAY, 1) });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (res.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([joined.joiningId]);
    });

    it('leaves out candidates who have not joined and clients billed per selection', async () => {
      const perJoining = await makeClient();
      await placement(perJoining, { stage: 'SELECTED' });
      await placement(perJoining, { stage: 'DROPPED' });
      const perSelection = await makeClient({ feeModel: 'PER_SELECTION' });
      await placement(perSelection);
      for (const client of [perJoining, perSelection]) {
        const res = await get(
          cookies.accounts,
          `/invoices/billable-joinings?clientId=${client.id}`,
        ).expect(200);
        expect(res.body.items).toEqual([]);
      }
    });

    it('says why a joining cannot be invoiced yet when no fee is agreed or the client has no GSTIN', async () => {
      const noFee = await makeClient({ feePaise: null });
      await placement(noFee);
      const noGstin = await makeClient({ gstin: null });
      await placement(noGstin);
      const a = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${noFee.id}`,
      ).expect(200);
      expect(a.body.items[0]).toMatchObject({
        feePaise: null,
        blockedReason:
          'No fee is agreed. Set one on the requirement or the client.',
      });
      const b = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${noGstin.id}`,
      ).expect(200);
      expect(b.body.items[0].blockedReason).toBe(
        `Add ${noGstin.name}'s GSTIN on the client.`,
      );
    });

    it('drops a joining once it is on a live invoice and brings it back when the invoice is voided', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const after = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(after.body.items).toEqual([]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Wrong fee.',
      }).expect(200);
      const back = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (back.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([p.joiningId]);
    });

    it('searches by candidate and pages on the server', async () => {
      const client = await makeClient();
      const a = await placement(client);
      await placement(client);
      await placement(client);
      const page = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}&pageSize=2&page=2`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
      const found = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}&q=${encodeURIComponent(a.name)}`,
      ).expect(200);
      expect(found.body.total).toBe(1);
    });

    it("shows a Manager only their own clients' joinings; Owner and Accounts see all; TL and Recruiter get 403", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      await placement(own);
      await placement(theirs);
      const query = (c: { id: string }) =>
        `/invoices/billable-joinings?clientId=${c.id}`;
      expect(
        (await get(cookies.manager, query(own)).expect(200)).body.total,
      ).toBe(1);
      expect(
        (await get(cookies.manager, query(theirs)).expect(200)).body.total,
      ).toBe(0);
      for (const who of ['boss', 'accounts'] as const) {
        expect(
          (await get(cookies[who], query(theirs)).expect(200)).body.total,
        ).toBe(1);
      }
      await get(cookies.tl, query(own)).expect(403);
      await get(cookies.recruiter, query(own)).expect(403);
    });

    it('rejects a bad client id with 400', async () => {
      await get(
        cookies.accounts,
        '/invoices/billable-joinings?clientId=nope',
      ).expect(400);
    });
  });

  describe('POST /invoices', () => {
    it('bills the agreed fee: the invoice total is the fee plus 18% GST, split CGST + SGST (201)', async () => {
      const client = await makeClient({ feePaise: 3_600_000 });
      const a = await placement(client, { requirementFee: 3_600_000 });
      const b = await placement(client, { requirementFee: 4_200_000 });
      const invoice = await raised(client.id, [a.joiningId, b.joiningId], {
        notes: '  Pay by NEFT.  ',
      });
      // ₹36,000 + ₹42,000 = ₹78,000; 9% = ₹7,020 each; total ₹92,040.
      expect(invoice).toMatchObject({
        client: { id: client.id, name: client.name },
        clientGstin: GSTIN_SAME_STATE,
        companyGstin: COMPANY_GSTIN,
        interState: false,
        invoiceDate: TODAY,
        dueDate: addDays(TODAY, 30),
        subtotalPaise: 7_800_000,
        gstRatePercent: 18,
        cgstPaise: 702_000,
        sgstPaise: 702_000,
        igstPaise: 0,
        totalPaise: 9_204_000,
        outstandingPaise: 9_204_000,
        status: 'ISSUED',
        standing: 'OPEN',
        lineCount: 2,
        notes: 'Pay by NEFT.',
        voided: null,
      });
      expect(invoice.code).toBeGreaterThan(0);
      expect(invoice.lines.map((l) => l.feePaise).sort()).toEqual([
        3_600_000, 4_200_000,
      ]);
      expect(invoice.lines.map((l) => l.candidateName).sort()).toEqual(
        [a.name, b.name].sort(),
      );
    });

    it('charges IGST when the client is in another state', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      expect(invoice).toMatchObject({
        interState: true,
        subtotalPaise: 3_600_000,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 648_000,
        totalPaise: 4_248_000,
      });
    });

    it('keeps the fee, name and GSTIN it was raised with when the client changes afterwards', async () => {
      const client = await makeClient({ feePaise: 3_600_000 });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      await prisma.client.update({
        where: { id: client.id },
        data: {
          feePaise: 9_900_000,
          name: 'Renamed',
          gstin: GSTIN_OTHER_STATE,
        },
      });
      const again = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(again.body).toMatchObject({
        client: { name: client.name },
        clientGstin: GSTIN_SAME_STATE,
        subtotalPaise: 3_600_000,
        totalPaise: 4_248_000,
      });
    });

    it('uses the dates it is given and keeps the due date after the invoice date', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId], {
        invoiceDate: addDays(TODAY, -3),
        dueDate: addDays(TODAY, 10),
      });
      expect(invoice).toMatchObject({
        invoiceDate: addDays(TODAY, -3),
        dueDate: addDays(TODAY, 10),
      });
      const q = await placement(client);
      const bad = await raise(cookies.accounts, client.id, [q.joiningId], {
        invoiceDate: TODAY,
        dueDate: addDays(TODAY, -1),
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe(
        "The due date can't be before the invoice date.",
      );
    });

    it('lets the Owner raise too', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const res = await raise(cookies.boss, client.id, [p.joiningId]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.createdBy.id).toBe(boss.id);
    });

    it('refuses a client with no GSTIN, naming the client (400)', async () => {
      const client = await makeClient({ gstin: null });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    });

    it('refuses a client billed per selection (400)', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('billed per selection');
    });

    it('refuses a joining with no fee on the requirement or the client (400)', async () => {
      const client = await makeClient({ feePaise: null });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `No fee is agreed for ${p.name}. Set one on the requirement or the client first.`,
      );
    });

    it('refuses a candidate who has not joined (400)', async () => {
      const client = await makeClient();
      const p = await placement(client, { stage: 'SELECTED' });
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('has not joined');
    });

    it('refuses a joining still in its billing period and says from when it can be billed (400)', async () => {
      const client = await makeClient({ billingDays: 60 });
      const p = await placement(client, { joiningDate: addDays(TODAY, -10) });
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(
        new RegExp(
          `^${p.name} can be billed from \\d{1,2} \\w{3} \\d{4}, when the billing period ends\\.$`,
        ),
      );
    });

    it("refuses a joining of another client (400) and one that doesn't exist (404)", async () => {
      const client = await makeClient();
      const other = await makeClient();
      const p = await placement(other);
      const wrong = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toContain('One invoice bills one client.');
      const missing = await raise(cookies.accounts, client.id, [randomUUID()]);
      expect(missing.status).toBe(404);
      const noClient = await raise(cookies.accounts, randomUUID(), [
        p.joiningId,
      ]);
      expect(noClient.status).toBe(404);
    });

    it('refuses a joining that is already on a live invoice, naming it (409)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const first = await raised(client.id, [p.joiningId]);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        `${p.name} is already billed on INV-${String(first.code).padStart(4, '0')}.`,
      );
    });

    it('lets only one of two raises at once win the joining (201 and 409)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const results = await Promise.all([
        raise(cookies.accounts, client.id, [p.joiningId]),
        raise(cookies.boss, client.id, [p.joiningId]),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const live = await prisma.invoiceLine.count({
        where: { joiningId: p.joiningId, archivedAt: null },
      });
      expect(live).toBe(1);
    });

    it('rejects an invoice over the largest amount, writing nothing (400)', async () => {
      const client = await makeClient({ feePaise: 1_500_000_000 });
      const a = await placement(client);
      const b = await placement(client);
      const res = await raise(cookies.accounts, client.id, [
        a.joiningId,
        b.joiningId,
      ]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('over ₹2.14 crore');
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });

    it('validates the body (400)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const bad = async (body: object) =>
        (await post(cookies.accounts, '/invoices', body)).status;
      expect(await bad({ clientId: client.id, joiningIds: [] })).toBe(400);
      expect(await bad({ clientId: client.id })).toBe(400);
      expect(await bad({ joiningIds: [p.joiningId] })).toBe(400);
      expect(await bad({ clientId: 'x', joiningIds: [p.joiningId] })).toBe(400);
      expect(await bad({ clientId: client.id, joiningIds: ['x'] })).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId, p.joiningId],
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: Array.from({ length: 101 }, () => randomUUID()),
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId],
          invoiceDate: '2026-02-31',
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId],
          invoiceDate: addDays(TODAY, 1),
        }),
      ).toBe(400);
      expect(
        await bad({ clientId: client.id, joiningIds: [p.joiningId], total: 1 }),
      ).toBe(400);
    });

    it('is for the Owner and Accounts only: Manager, TL and Recruiter get 403', async () => {
      const client = await makeClient();
      const p = await placement(client);
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await raise(cookies[who], client.id, [p.joiningId]).expect(403);
      }
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });
  });

  describe('GET /invoices and GET /invoices/:id', () => {
    it('lists newest first with the totals of every match, not just the page', async () => {
      const client = await makeClient();
      const a = await placement(client);
      const b = await placement(client);
      const c = await placement(client);
      const first = await raised(client.id, [a.joiningId], {
        invoiceDate: addDays(TODAY, -2),
      });
      const second = await raised(client.id, [b.joiningId, c.joiningId], {
        invoiceDate: addDays(TODAY, -1),
      });
      const res = await get(
        cookies.accounts,
        `/invoices?clientId=${client.id}&pageSize=1`,
      ).expect(200);
      expect(res.body).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 1,
        invoicedPaise: first.totalPaise + second.totalPaise,
        outstandingPaise: first.totalPaise + second.totalPaise,
      });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        id: second.id,
        lineCount: 2,
        firstLine: { candidateName: expect.any(String) },
      });
    });

    it('filters by standing: open, overdue and void', async () => {
      const client = await makeClient();
      const open = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const overdue = await raised(
        client.id,
        [(await placement(client)).joiningId],
        {
          invoiceDate: addDays(TODAY, -40),
          dueDate: addDays(TODAY, -10),
        },
      );
      const voided = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${voided.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const ids = async (standing: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/invoices?clientId=${client.id}&standing=${standing}`,
            ).expect(200)
          ).body.items as Invoice[]
        ).map((i) => i.id);
      expect(await ids('OPEN')).toEqual([open.id]);
      expect(await ids('OVERDUE')).toEqual([overdue.id]);
      expect(await ids('VOID')).toEqual([voided.id]);
      expect(await ids('PAID')).toEqual([]);
      const all = await get(
        cookies.accounts,
        `/invoices?clientId=${client.id}`,
      ).expect(200);
      // The void invoice is listed, but its amount is out of the totals.
      expect(all.body.total).toBe(3);
      expect(all.body.invoicedPaise).toBe(open.totalPaise + overdue.totalPaise);
      const row = (all.body.items as Invoice[]).find(
        (i) => i.id === overdue.id,
      );
      expect(row).toMatchObject({
        standing: 'OVERDUE',
        outstandingPaise: overdue.totalPaise,
      });
    });

    it('searches by invoice code, client name and billed candidate', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const ids = async (q: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/invoices?clientId=${client.id}&q=${encodeURIComponent(q)}`,
            ).expect(200)
          ).body.items as Invoice[]
        ).map((i) => i.id);
      expect(await ids(`INV-${String(invoice.code).padStart(4, '0')}`)).toEqual(
        [invoice.id],
      );
      expect(await ids(String(invoice.code))).toEqual([invoice.id]);
      expect(await ids(client.name.toLowerCase())).toEqual([invoice.id]);
      expect(await ids(p.name)).toEqual([invoice.id]);
      expect(await ids('nobody-by-this-name')).toEqual([]);
    });

    it("limits a Manager to their own clients' invoices; out of scope is 404", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      const ownInvoice = await raised(own.id, [
        (await placement(own)).joiningId,
      ]);
      const theirInvoice = await raised(theirs.id, [
        (await placement(theirs)).joiningId,
      ]);
      const list = await get(cookies.manager, '/invoices?pageSize=100').expect(
        200,
      );
      const ids = (list.body.items as Invoice[]).map((i) => i.id);
      expect(ids).toContain(ownInvoice.id);
      expect(ids).not.toContain(theirInvoice.id);
      await get(cookies.manager, `/invoices/${ownInvoice.id}`).expect(200);
      await get(cookies.manager, `/invoices/${theirInvoice.id}`).expect(404);
      await get(cookies.boss, `/invoices/${theirInvoice.id}`).expect(200);
      await get(cookies.accounts, `/invoices/${theirInvoice.id}`).expect(200);
      await get(cookies.tl, `/invoices/${ownInvoice.id}`).expect(403);
      await get(cookies.recruiter, '/invoices').expect(403);
    });

    it('404s an unknown invoice and 400s a bad id', async () => {
      await get(cookies.accounts, `/invoices/${randomUUID()}`).expect(404);
      await get(cookies.accounts, '/invoices/not-a-uuid').expect(400);
    });

    it('rejects bad list filters (400)', async () => {
      await get(cookies.accounts, '/invoices?standing=LATE').expect(400);
      await get(cookies.accounts, '/invoices?from=2026-02-31').expect(400);
      await get(cookies.accounts, '/invoices?pageSize=1000').expect(400);
    });
  });

  describe('GET /invoices/:id/pdf', () => {
    const pdfOf = (cookie: string, id: string) =>
      get(cookie, `/invoices/${id}/pdf`)
        // A binary body arrives as a Buffer.
        .responseType('blob');

    it('downloads a tax invoice as a PDF attachment whose total is the invoice total (200)', async () => {
      const client = await makeClient();
      const p = await placement(client, { title: 'Telecaller PDF' });
      const invoice = await raised(client.id, [p.joiningId]);
      const res = await pdfOf(cookies.accounts, invoice.id).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="invoice-INV-${String(invoice.code).padStart(4, '0')}.pdf"; filename*=UTF-8''invoice-INV-${String(invoice.code).padStart(4, '0')}.pdf`,
      );
      const body = res.body as Buffer;
      expect(Number(res.headers['content-length'])).toBe(body.length);
      const text = body.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('(TAX INVOICE)');
      expect(text).toContain(`(GSTIN ${COMPANY_GSTIN})`);
      expect(text).toContain(`(GSTIN ${GSTIN_SAME_STATE})`);
      expect(text).toContain(`(${p.name})`);
      expect(text).toContain('(Telecaller PDF)');
      // The 36,000 fee, 9% CGST and SGST of 3,240 each, and 42,480 in all: the stored amounts.
      expect(invoice.totalPaise).toBe(4_248_000);
      expect(text).toContain('(INR 36,000.00)');
      expect(text).toContain('(INR 3,240.00)');
      expect(text).toContain('(INR 42,480.00)');
    });

    it('shows one IGST amount for a client in another state', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const text = (
        (await pdfOf(cookies.boss, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      expect(text).toContain('(IGST 18%)');
      expect(text).toContain('(INR 6,480.00)');
      expect(text).not.toContain('(CGST 9%)');
      expect(text).toContain('(INR 42,480.00)');
    });

    it('still downloads a void invoice and marks it void', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Wrong client.',
      }).expect(200);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      expect(text).toMatch(/\(VOID\. Voided on .* by Deepa: Wrong client\.\)/);
    });

    it('continues an invoice with many joinings on more pages', async () => {
      const client = await makeClient({ feePaise: 100_000 });
      const joiningIds: string[] = [];
      for (let i = 0; i < 30; i++) {
        joiningIds.push((await placement(client)).joiningId);
      }
      const invoice = await raised(client.id, joiningIds);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      const pages = text.match(/\/Type \/Page /g)?.length ?? 0;
      expect(pages).toBeGreaterThan(1);
      expect(text).toContain(`(Page ${pages} of ${pages})`);
      for (const line of invoice.lines) {
        expect(text).toContain(`(${line.candidateName})`);
      }
    });

    it("limits a Manager to their own clients' invoices (404 otherwise); TL and Recruiter get 403", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      const ownInvoice = await raised(own.id, [
        (await placement(own)).joiningId,
      ]);
      const theirInvoice = await raised(theirs.id, [
        (await placement(theirs)).joiningId,
      ]);
      await pdfOf(cookies.manager, ownInvoice.id).expect(200);
      await pdfOf(cookies.manager, theirInvoice.id).expect(404);
      await pdfOf(cookies.tl, ownInvoice.id).expect(403);
      await pdfOf(cookies.recruiter, ownInvoice.id).expect(403);
    });

    it('404s an unknown invoice and 400s a bad id', async () => {
      await pdfOf(cookies.accounts, randomUUID()).expect(404);
      await pdfOf(cookies.accounts, 'not-a-uuid').expect(400);
    });
  });

  describe('POST /invoices/:id/void', () => {
    it('voids with a reason, frees the joining and writes the audit row (200)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const res = await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: '  Billed at the wrong fee.  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'VOID',
        standing: 'VOID',
        outstandingPaise: 0,
        voided: {
          reason: 'Billed at the wrong fee.',
          voidedBy: { id: accounts.id },
        },
      });
      const audit = await prisma.invoiceVoid.findUniqueOrThrow({
        where: { invoiceId: invoice.id },
      });
      expect(audit.voidedById).toBe(accounts.id);
      // The lines are archived with the invoice, and the joining can be billed again.
      expect(
        await prisma.invoiceLine.count({
          where: { invoiceId: invoice.id, archivedAt: null },
        }),
      ).toBe(0);
      const again = await raised(client.id, [p.joiningId]);
      expect(again.code).toBeGreaterThan(invoice.code);
    });

    it('answers 409 when the invoice is already void, also for two voids at once', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const second = await post(cookies.boss, `/invoices/${invoice.id}/void`, {
        reason: 'Again.',
      });
      expect(second.status).toBe(409);
      expect(second.body.message).toBe('This invoice is already void.');

      const other = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const race = await Promise.all([
        post(cookies.accounts, `/invoices/${other.id}/void`, {
          reason: 'One.',
        }),
        post(cookies.boss, `/invoices/${other.id}/void`, { reason: 'Two.' }),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.invoiceVoid.count({ where: { invoiceId: other.id } }),
      ).toBe(1);
    });

    it('needs a reason (400) and is for the Owner and Accounts only (403)', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      for (const body of [
        {},
        { reason: '' },
        { reason: '   ' },
        { reason: 'x'.repeat(501) },
      ]) {
        await post(
          cookies.accounts,
          `/invoices/${invoice.id}/void`,
          body,
        ).expect(400);
      }
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await post(cookies[who], `/invoices/${invoice.id}/void`, {
          reason: 'No.',
        }).expect(403);
      }
      const still = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(still.body.status).toBe('ISSUED');
    });

    it('404s an unknown invoice', async () => {
      await post(cookies.accounts, `/invoices/${randomUUID()}/void`, {
        reason: 'Nope.',
      }).expect(404);
    });
  });
});
