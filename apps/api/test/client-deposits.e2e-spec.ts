import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Deposit = {
  id: string;
  kind: string;
  status: string;
  clientId: string;
  agreementId: string | null;
  balancePaise: number;
  closedBy: { id: string } | null;
};
type Entry = {
  id: string;
  kind: string;
  amountPaise: number;
  deltaPaise: number;
  balanceAfterPaise: number;
  invoiceNumber: string | null;
  reversesId: string | null;
  reversed: boolean;
  note: string | null;
};
type List = {
  items: Deposit[];
  total: number;
  heldPaise: number;
  openCount: number;
};
type Ledger = { items: Entry[]; total: number };

// T-907 (F-174, D-312 to D-314): security deposits and advances with an append-only ledger.
describe('Client deposits and advances (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  const agreementIds: string[] = [];
  const today = indiaDay(new Date());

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

  const api = (cookie: string) => ({
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/client-deposits${path}`)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1/client-deposits${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
  });

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Traders ${randomUUID().slice(0, 8)}`,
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
    total = 100_000,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const half = Math.floor(total / 4);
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
        subtotalPaise: total - 2 * half,
        gstRatePercent: 18,
        cgstPaise: half,
        sgstPaise: half,
        igstPaise: 0,
        totalPaise: total,
        settledPaise: 0,
        status,
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  const settledOf = async (id: string) =>
    (await prisma.invoice.findUniqueOrThrow({ where: { id } })).settledPaise;

  const open = (
    cookie: string,
    clientId: string,
    amountPaise = 500_000,
    extra: object = {},
  ) =>
    api(cookie).post('', {
      clientId,
      kind: 'SECURITY_DEPOSIT',
      title: 'Staffing deposit',
      amountPaise,
      receivedOn: today,
      method: 'BANK_TRANSFER',
      reference: 'UTR1',
      ...extra,
    });

  const openId = async (clientId: string, amountPaise = 500_000) => {
    const res = await open(cookies.accounts, clientId, amountPaise);
    expect(res.status).toBe(201);
    return (res.body as Deposit).id;
  };

  const record = (id: string, body: object, cookie = cookies.accounts) =>
    api(cookie).post(`/${id}/entries`, { occurredOn: today, ...body });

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
  });

  afterAll(async () => {
    const deposits = { client: { id: { in: clientIds } } };
    // The ledger refuses DELETE (D-313); the test lifts the trigger for its own rows only, then puts it back.
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" DISABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDepositEntry.deleteMany({
      where: { deposit: deposits, kind: 'REVERSAL' },
    });
    await prisma.clientDepositEntry.deleteMany({
      where: { deposit: deposits },
    });
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" ENABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDeposit.deleteMany({ where: deposits });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.clientAgreement.deleteMany({
      where: { id: { in: agreementIds } },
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

  describe('opening', () => {
    it('Accounts opens a deposit with the first receipt; the balance is the ledger sum', async () => {
      const res = await open(cookies.accounts, own.id);
      expect(res.status).toBe(201);
      const body = res.body as Deposit;
      expect(body).toMatchObject({
        status: 'OPEN',
        kind: 'SECURITY_DEPOSIT',
        balancePaise: 500_000,
        clientId: own.id,
        closedBy: null,
      });
      const ledger = await api(cookies.accounts).get(`/${body.id}/entries`);
      const entries = (ledger.body as Ledger).items;
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        kind: 'RECEIVED',
        amountPaise: 500_000,
        deltaPaise: 500_000,
        balanceAfterPaise: 500_000,
      });
    });

    it('can tie the money to one of the client’s own agreements, and no other', async () => {
      const mine = await prisma.clientAgreement.create({
        data: {
          clientId: own.id,
          kind: 'MSA',
          title: 'MSA 2026',
          effectiveOn: toDbDate(today),
        },
      });
      const theirs = await prisma.clientAgreement.create({
        data: {
          clientId: other.id,
          kind: 'MSA',
          title: 'MSA other',
          effectiveOn: toDbDate(today),
        },
      });
      agreementIds.push(mine.id, theirs.id);
      const ok = await open(cookies.boss, own.id, 100_000, {
        kind: 'ADVANCE',
        agreementId: mine.id,
      });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ agreementId: mine.id, kind: 'ADVANCE' });
      const bad = await open(cookies.boss, own.id, 100_000, {
        agreementId: theirs.id,
      });
      expect(bad.status).toBe(400);
    });

    it('refuses bad input: zero, fractions, future date, unknown client', async () => {
      expect((await open(cookies.accounts, own.id, 0)).status).toBe(400);
      expect((await open(cookies.accounts, own.id, 10.5)).status).toBe(400);
      expect(
        (
          await open(cookies.accounts, own.id, 1000, {
            receivedOn: addDays(today, 1),
          })
        ).status,
      ).toBe(400);
      expect((await open(cookies.accounts, randomUUID(), 1000)).status).toBe(
        404,
      );
    });

    it('only the Owner and Accounts write; everyone but Owner, Manager and Accounts is shut out of reading', async () => {
      for (const role of [
        'manager',
        'otherManager',
        'tl',
        'recruiter',
      ] as const) {
        expect((await open(cookies[role], own.id)).status).toBe(403);
      }
      for (const role of ['tl', 'recruiter'] as const) {
        expect((await api(cookies[role]).get('')).status).toBe(403);
      }
    });
  });

  describe('scope', () => {
    it('a Manager reads only the deposits of their own clients; a stranger gets 404', async () => {
      const mine = await openId(own.id);
      const theirs = await openId(other.id);
      const list = await api(cookies.manager).get('?pageSize=100');
      const ids = (list.body as List).items.map((d) => d.id);
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
      expect((await api(cookies.manager).get(`/${mine}`)).status).toBe(200);
      expect((await api(cookies.manager).get(`/${theirs}`)).status).toBe(404);
      expect(
        (await api(cookies.manager).get(`/${theirs}/entries`)).status,
      ).toBe(404);
      const all = await api(cookies.accounts).get('?pageSize=100');
      const allIds = (all.body as List).items.map((d) => d.id);
      expect(allIds).toEqual(expect.arrayContaining([mine, theirs]));
    });

    it('lists with the held total and open count, and filters by status and client', async () => {
      const id = await openId(own.id, 250_000);
      const res = await api(cookies.accounts).get(
        `?clientId=${own.id}&status=OPEN&pageSize=100`,
      );
      const body = res.body as List;
      expect(body.items.every((d) => d.clientId === own.id)).toBe(true);
      expect(body.items.find((d) => d.id === id)?.balancePaise).toBe(250_000);
      expect(body.openCount).toBeGreaterThan(0);
      expect(body.heldPaise).toBeGreaterThanOrEqual(250_000);
    });

    it('a Manager cannot write even on their own client', async () => {
      const id = await openId(own.id);
      const res = await record(
        id,
        { kind: 'REFUND', amountPaise: 1 },
        cookies.manager,
      );
      expect(res.status).toBe(403);
    });
  });

  describe('the ledger', () => {
    it('adds money, takes it out, and never lets it pass what is held', async () => {
      const id = await openId(own.id, 100_000);
      const more = await record(id, { kind: 'RECEIVED', amountPaise: 50_000 });
      expect(more.status).toBe(201);
      expect((more.body as Deposit).balancePaise).toBe(150_000);
      const refund = await record(id, {
        kind: 'REFUND',
        amountPaise: 40_000,
        method: 'UPI',
      });
      expect((refund.body as Deposit).balancePaise).toBe(110_000);
      const forfeit = await record(id, {
        kind: 'FORFEIT',
        amountPaise: 10_000,
        note: 'Penalty',
      });
      expect((forfeit.body as Deposit).balancePaise).toBe(100_000);
      const over = await record(id, { kind: 'REFUND', amountPaise: 100_001 });
      expect(over.status).toBe(400);
      const ledger = await api(cookies.boss).get(`/${id}/entries`);
      const items = (ledger.body as Ledger).items;
      expect(items.map((e) => e.kind)).toEqual([
        'FORFEIT',
        'REFUND',
        'RECEIVED',
        'RECEIVED',
      ]);
      expect(items.map((e) => e.balanceAfterPaise)).toEqual([
        100_000, 110_000, 150_000, 100_000,
      ]);
      expect((ledger.body as Ledger).total).toBe(4);
      const paged = await api(cookies.boss).get(
        `/${id}/entries?page=2&pageSize=3`,
      );
      expect((paged.body as Ledger).items).toHaveLength(1);
    });

    it('refuses an offset with no invoice, and an invoice on any other kind', async () => {
      const id = await openId(own.id);
      expect(
        (await record(id, { kind: 'OFFSET', amountPaise: 100 })).status,
      ).toBe(400);
      const inv = await invoice(own);
      expect(
        (await record(id, { kind: 'REFUND', amountPaise: 100, invoiceId: inv }))
          .status,
      ).toBe(400);
    });

    it('rows are append-only at the database', async () => {
      const id = await openId(own.id);
      const row = await prisma.clientDepositEntry.findFirstOrThrow({
        where: { depositId: id },
      });
      await expect(
        prisma.clientDepositEntry.update({
          where: { id: row.id },
          data: { note: 'x' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.clientDepositEntry.delete({ where: { id: row.id } }),
      ).rejects.toThrow(/append-only/);
    });
  });

  describe('offset against an invoice', () => {
    it('settles the invoice and lowers the balance in one step', async () => {
      const id = await openId(own.id, 300_000);
      const inv = await invoice(own, 100_000);
      const res = await record(id, {
        kind: 'OFFSET',
        amountPaise: 60_000,
        invoiceId: inv,
      });
      expect(res.status).toBe(201);
      expect((res.body as Deposit).balancePaise).toBe(240_000);
      expect(await settledOf(inv)).toBe(60_000);
      const ledger = await api(cookies.accounts).get(`/${id}/entries`);
      const top = (ledger.body as Ledger).items[0];
      expect(top).toMatchObject({
        kind: 'OFFSET',
        amountPaise: 60_000,
        deltaPaise: -60_000,
      });
      expect(top.invoiceNumber).toBeTruthy();
    });

    it('refuses more than the invoice owes, more than is held, another client’s invoice, and a void one', async () => {
      const id = await openId(own.id, 50_000);
      const small = await invoice(own, 20_000);
      expect(
        (
          await record(id, {
            kind: 'OFFSET',
            amountPaise: 20_001,
            invoiceId: small,
          })
        ).status,
      ).toBe(400);
      const big = await invoice(own, 400_000);
      expect(
        (
          await record(id, {
            kind: 'OFFSET',
            amountPaise: 50_001,
            invoiceId: big,
          })
        ).status,
      ).toBe(400);
      const foreign = await invoice(other, 100_000);
      expect(
        (
          await record(id, {
            kind: 'OFFSET',
            amountPaise: 1_000,
            invoiceId: foreign,
          })
        ).status,
      ).toBe(404);
      const voided = await invoice(own, 100_000, 'VOID');
      expect(
        (
          await record(id, {
            kind: 'OFFSET',
            amountPaise: 1_000,
            invoiceId: voided,
          })
        ).status,
      ).toBe(409);
      expect(await settledOf(small)).toBe(0);
      expect(await settledOf(big)).toBe(0);
    });

    it('two offsets at once never take more than the balance (the deposit row is locked)', async () => {
      const id = await openId(own.id, 100_000);
      const a = await invoice(own, 100_000);
      const b = await invoice(own, 100_000);
      const [r1, r2] = await Promise.all([
        record(id, { kind: 'OFFSET', amountPaise: 70_000, invoiceId: a }),
        record(id, { kind: 'OFFSET', amountPaise: 70_000, invoiceId: b }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([201, 400]);
      const dep = await api(cookies.accounts).get(`/${id}`);
      expect((dep.body as Deposit).balancePaise).toBe(30_000);
      expect((await settledOf(a)) + (await settledOf(b))).toBe(70_000);
    });
  });

  describe('racing the invoice and the ledger', () => {
    it('an offset racing a payment on the same invoice sees what is owed after the payment', async () => {
      const id = await openId(own.id, 100_000);
      const inv = await invoice(own, 100_000);
      const paying = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${inv} FOR UPDATE`;
        await new Promise((resolve) => setTimeout(resolve, 600));
        await tx.invoice.update({
          where: { id: inv },
          data: { settledPaise: { increment: 90_000 } },
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const [res] = await Promise.all([
        record(id, { kind: 'OFFSET', amountPaise: 50_000, invoiceId: inv }),
        paying,
      ]);
      expect(res.status).toBe(400);
      expect(await settledOf(inv)).toBe(90_000);
      expect((await api(cookies.accounts).get(`/${id}`)).body).toMatchObject({
        balancePaise: 100_000,
      });
    });

    it('an offset racing the reversal of another keeps the balance and both invoices consistent', async () => {
      const id = await openId(own.id, 100_000);
      const a = await invoice(own, 100_000);
      const b = await invoice(own, 100_000);
      await record(id, { kind: 'OFFSET', amountPaise: 60_000, invoiceId: a });
      const first = (
        (await api(cookies.accounts).get(`/${id}/entries`)).body as Ledger
      ).items[0];
      const [reversed, offset] = await Promise.all([
        api(cookies.accounts).post(`/${id}/entries/${first.id}/reverse`, {
          reason: 'Wrong invoice.',
        }),
        record(id, { kind: 'OFFSET', amountPaise: 70_000, invoiceId: b }),
      ]);
      expect(reversed.status).toBe(200);
      expect([201, 400]).toContain(offset.status);
      const balance = (
        (await api(cookies.accounts).get(`/${id}`)).body as Deposit
      ).balancePaise;
      expect(balance).toBe(
        100_000 - (await settledOf(a)) - (await settledOf(b)),
      );
      expect(await settledOf(a)).toBe(0);
      expect(balance).toBe(offset.status === 201 ? 30_000 : 100_000);
    });
  });

  describe('reversing', () => {
    it('undoes an offset: the invoice owes again and the balance is back', async () => {
      const id = await openId(own.id, 200_000);
      const inv = await invoice(own, 100_000);
      await record(id, { kind: 'OFFSET', amountPaise: 80_000, invoiceId: inv });
      const ledger = await api(cookies.accounts).get(`/${id}/entries`);
      const offset = (ledger.body as Ledger).items[0];
      const res = await api(cookies.accounts).post(
        `/${id}/entries/${offset.id}/reverse`,
        {
          reason: 'Wrong invoice.',
        },
      );
      expect(res.status).toBe(200);
      expect((res.body as Deposit).balancePaise).toBe(200_000);
      expect(await settledOf(inv)).toBe(0);
      const after = (await api(cookies.accounts).get(`/${id}/entries`))
        .body as Ledger;
      expect(after.items[0]).toMatchObject({
        kind: 'REVERSAL',
        reversesId: offset.id,
        note: 'Wrong invoice.',
        deltaPaise: 80_000,
      });
      expect(after.items.find((e) => e.id === offset.id)?.reversed).toBe(true);
    });

    it('refuses a second reversal, a reversal of a reversal, a missing reason and a stranger’s row', async () => {
      const id = await openId(own.id, 100_000);
      await record(id, { kind: 'REFUND', amountPaise: 10_000 });
      const items = (
        (await api(cookies.accounts).get(`/${id}/entries`)).body as Ledger
      ).items;
      const refund = items[0];
      const reverse = (
        entryId: string,
        body: object = { reason: 'Mistake.' },
      ) =>
        api(cookies.accounts).post(`/${id}/entries/${entryId}/reverse`, body);
      expect((await reverse(refund.id, {})).status).toBe(400);
      expect((await reverse(refund.id)).status).toBe(200);
      expect((await reverse(refund.id)).status).toBe(409);
      const reversal = (
        (await api(cookies.accounts).get(`/${id}/entries`)).body as Ledger
      ).items[0];
      expect(reversal.kind).toBe('REVERSAL');
      expect((await reverse(reversal.id)).status).toBe(400);
      expect((await reverse(randomUUID())).status).toBe(404);
    });

    it('will not reverse a receipt that was already spent', async () => {
      const id = await openId(own.id, 100_000);
      await record(id, { kind: 'REFUND', amountPaise: 90_000 });
      const first = (
        (await api(cookies.accounts).get(`/${id}/entries`)).body as Ledger
      ).items.at(-1);
      const res = await api(cookies.accounts).post(
        `/${id}/entries/${first?.id}/reverse`,
        { reason: 'Never came.' },
      );
      expect(res.status).toBe(409);
      expect((await api(cookies.accounts).get(`/${id}`)).body).toMatchObject({
        balancePaise: 10_000,
      });
    });
  });

  describe('closing', () => {
    it('needs a refund or forfeit for a balance left, then closes at zero', async () => {
      const id = await openId(own.id, 100_000);
      const refused = await api(cookies.accounts).post(`/${id}/close`, {});
      expect(refused.status).toBe(409);
      const res = await api(cookies.accounts).post(`/${id}/close`, {
        remaining: 'REFUND',
        note: 'Contract ended.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'CLOSED',
        balancePaise: 0,
        closedBy: { id: accounts.id },
      });
      const top = (
        (await api(cookies.accounts).get(`/${id}/entries`)).body as Ledger
      ).items[0];
      expect(top).toMatchObject({
        kind: 'REFUND',
        amountPaise: 100_000,
        balanceAfterPaise: 0,
      });
      expect(
        (await record(id, { kind: 'RECEIVED', amountPaise: 1 })).status,
      ).toBe(409);
      expect(
        (await api(cookies.accounts).post(`/${id}/close`, {})).status,
      ).toBe(409);
      const reverseTop = await api(cookies.accounts).post(
        `/${id}/entries/${top.id}/reverse`,
        { reason: 'x' },
      );
      expect(reverseTop.status).toBe(409);
    });

    it('closes an emptied deposit with nothing to settle, and forfeits a balance when asked', async () => {
      const emptied = await openId(own.id, 5_000);
      await record(emptied, { kind: 'REFUND', amountPaise: 5_000 });
      expect(
        (await api(cookies.boss).post(`/${emptied}/close`, {})).body,
      ).toMatchObject({ status: 'CLOSED' });
      const kept = await openId(own.id, 7_000);
      await api(cookies.boss).post(`/${kept}/close`, { remaining: 'FORFEIT' });
      const top = (
        (await api(cookies.boss).get(`/${kept}/entries`)).body as Ledger
      ).items[0];
      expect(top.kind).toBe('FORFEIT');
    });
  });
});
