import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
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

type Row = {
  invoiceId: string;
  daysOverdue: number;
  outstandingPaise: number;
  debitOwedPaise: number;
  reminders: { count: number; lastAt: string | null };
  commitment: {
    id: string;
    amountPaise: number;
    promisedOn: string;
    missed: boolean;
  } | null;
  escalation: { id: string } | null;
};
type List = {
  items: Row[];
  total: number;
  overdueCount: number;
  overduePaise: number;
  missedCount: number;
  escalatedCount: number;
};

// T-861 (F-128, D-177 to D-179): promises to pay and escalations on overdue invoices.
describe('Collections follow-up (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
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
        .get(`/api/v1/collections${path}`)
        .set('Cookie', cookie),
    // Raising notifies every Owner of the agency, and other specs delete their Owners in afterAll while
    // this runs: the notification insert can then hit a user that just went (a 409 "still in use").
    // Retry that one answer; any other answer is returned as it is.
    post: async (path: string, body: object) => {
      let res: request.Response;
      for (let attempt = 0; ; attempt++) {
        res = await request(app.getHttpServer())
          .post(`/api/v1/collections${path}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body);
        const raceLost =
          res.status === 409 &&
          JSON.stringify(res.body).includes('is still in use');
        if (!raceLost || attempt >= 5) return res;
      }
    },
  });

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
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

  /** An issued invoice for `total` paise, due `dueInDays` days from today (negative = overdue). */
  async function invoice(
    owner: { id: string; name: string },
    dueInDays: number,
    total = 100_000,
    settled = 0,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const date = addDays(today, dueInDays - 30);
    const half = Math.floor(total / 4);
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId: owner.id,
        clientName: owner.name,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(addDays(today, dueInDays)),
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
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  const tomorrow = addDays(today, 1);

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
    const mine = { invoiceId: { in: invoiceIds } };
    await prisma.paymentCommitmentChange.deleteMany({
      where: { commitment: mine },
    });
    await prisma.paymentCommitment.deleteMany({ where: mine });
    await prisma.collectionEscalationChange.deleteMany({
      where: { escalation: mine },
    });
    await prisma.collectionEscalation.deleteMany({ where: mine });
    await prisma.invoiceNote.deleteMany({ where: mine });
    await prisma.invoiceEmail.deleteMany({ where: mine });
    await prisma.billingDisputeChange.deleteMany({
      where: { dispute: mine },
    });
    await prisma.billingDispute.deleteMany({ where: mine });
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

  describe('the list', () => {
    let overdue: string;
    let overdueOther: string;
    let overdueDayOne: string;

    beforeAll(async () => {
      overdue = await invoice(own, -10, 100_000, 25_000);
      overdueDayOne = await invoice(own, -1, 50_000);
      overdueOther = await invoice(other, -5, 70_000);
      // Never on the list: due today (not yet overdue), paid in full, void.
      await invoice(own, 0);
      await invoice(own, -20, 40_000, 40_000);
      await invoice(own, -20, 40_000, 0, 'VOID');
      await prisma.invoiceEmail.createMany({
        data: [
          { status: 'SENT' },
          { status: 'SENT' },
          { status: 'FAILED' },
        ].map(({ status }) => ({
          invoiceId: overdue,
          kind: 'REMINDER' as const,
          toEmail: 'accounts@client.example.test',
          subject: 'Reminder',
          status: status as 'SENT' | 'FAILED',
          sentById: accounts.id,
        })),
      });
      await prisma.invoiceEmail.create({
        data: {
          invoiceId: overdue,
          kind: 'INVOICE',
          toEmail: 'accounts@client.example.test',
          subject: 'Invoice',
          status: 'SENT',
          sentById: accounts.id,
        },
      });
    });

    it('lists only unpaid, issued invoices past their due date, longest overdue first', async () => {
      const res = await api(cookies.accounts).get(`?clientId=${own.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as List;
      expect(body.items.map((r) => r.invoiceId)).toEqual([
        overdue,
        overdueDayOne,
      ]);
      expect(body.items.map((r) => r.daysOverdue)).toEqual([10, 1]);
      expect(body.items.map((r) => r.outstandingPaise)).toEqual([
        75_000, 50_000,
      ]);
      expect(body.total).toBe(2);
      expect(body.overdueCount).toBe(2);
      expect(body.overduePaise).toBe(125_000);
    });

    it('adds unpaid debit notes to what an overdue invoice owes, not paid ones (D-972)', async () => {
      const mine = await client(manager.id);
      const inv = await invoice(mine, -4, 10_000);
      const note = async (total: number, paid: boolean) =>
        prisma.invoiceNote.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            ...noteNumbering('DEBIT', today),
            invoiceId: inv,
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
      await note(2_500, false);
      await note(900, true);
      const res = await api(cookies.boss).get(`?clientId=${mine.id}`);
      const body = res.body as List;
      expect(body.items[0]).toMatchObject({
        outstandingPaise: 10_000,
        debitOwedPaise: 2_500,
      });
      expect(body.overduePaise).toBe(12_500);
    });

    it('counts only sent reminders, not failed attempts or the invoice mail', async () => {
      const res = await api(cookies.boss).get(`?clientId=${own.id}`);
      const rows = (res.body as List).items;
      expect(rows[0]?.reminders.count).toBe(2);
      expect(rows[0]?.reminders.lastAt).not.toBeNull();
      expect(rows[1]?.reminders).toEqual({ count: 0, lastAt: null });
    });

    it("shows a Manager only their own clients' invoices", async () => {
      const mine = (await api(cookies.manager).get('')).body as List;
      const ids = mine.items.map((r) => r.invoiceId);
      expect(ids).toContain(overdue);
      expect(ids).not.toContain(overdueOther);
      const all = (await api(cookies.boss).get('?pageSize=100')).body as List;
      expect(all.items.map((r) => r.invoiceId)).toEqual(
        expect.arrayContaining([overdue, overdueOther]),
      );
      const none = (await api(cookies.otherManager).get(`?clientId=${own.id}`))
        .body as List;
      expect(none.total).toBe(0);
    });

    it('searches by client name or invoice number and pages with totals over every match', async () => {
      const byName = (
        await api(cookies.boss).get(`?q=${other.name.toUpperCase()}`)
      ).body as List;
      expect(byName.items.map((r) => r.invoiceId)).toEqual([overdueOther]);
      const page = (
        await api(cookies.boss).get(`?clientId=${own.id}&pageSize=1&page=2`)
      ).body as List;
      expect(page.items.map((r) => r.invoiceId)).toEqual([overdueDayOne]);
      expect(page.total).toBe(2);
      expect(page.overdueCount).toBe(2);
      const past = (
        await api(cookies.boss).get(`?clientId=${own.id}&page=9999`)
      ).body as List;
      expect(past.items).toEqual([]);
    });

    it('refuses a TL and a Recruiter (403) and bad filters (400)', async () => {
      expect((await api(cookies.tl).get('')).status).toBe(403);
      expect((await api(cookies.recruiter).get('')).status).toBe(403);
      expect((await api(cookies.boss).get('?focus=NOPE')).status).toBe(400);
      expect((await api(cookies.boss).get('?clientId=nope')).status).toBe(400);
    });
  });

  describe('commitments', () => {
    let target: string;
    let commitmentId: string;

    beforeAll(async () => {
      target = await invoice(own, -15, 100_000, 20_000);
    });

    it('lets Accounts record one, and refuses a Manager, a TL and a bad body', async () => {
      const body = {
        amountPaise: 30_000,
        promisedOn: tomorrow,
        note: ' Call ',
      };
      expect(
        (await api(cookies.manager).post(`/${target}/commitments`, body))
          .status,
      ).toBe(403);
      expect(
        (await api(cookies.tl).post(`/${target}/commitments`, body)).status,
      ).toBe(403);
      const bad = [
        { amountPaise: 0, promisedOn: tomorrow },
        { amountPaise: 1.5, promisedOn: tomorrow },
        { amountPaise: 1000, promisedOn: 'tomorrow' },
        { amountPaise: 1000, promisedOn: '2026-02-30' },
        { amountPaise: 1000, promisedOn: addDays(today, -1) },
        { amountPaise: 1000, promisedOn: tomorrow, extra: true },
      ];
      for (const b of bad) {
        expect(
          (await api(cookies.accounts).post(`/${target}/commitments`, b))
            .status,
          JSON.stringify(b),
        ).toBe(400);
      }
      const res = await api(cookies.accounts).post(
        `/${target}/commitments`,
        body,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        invoiceId: target,
        amountPaise: 30_000,
        promisedOn: tomorrow,
        note: 'Call',
        status: 'OPEN',
        missed: false,
        createdBy: { id: accounts.id },
        closedBy: null,
      });
      commitmentId = (res.body as { id: string }).id;
      const log = await prisma.paymentCommitmentChange.findMany({
        where: { commitmentId },
      });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        fromStatus: null,
        toStatus: 'OPEN',
        changedById: accounts.id,
      });
    });

    it('allows one open commitment per invoice, even for two calls at once', async () => {
      const again = await api(cookies.boss).post(`/${target}/commitments`, {
        amountPaise: 1_000,
        promisedOn: tomorrow,
      });
      expect(again.status).toBe(409);
      const fresh = await invoice(own, -3);
      const body = { amountPaise: 1_000, promisedOn: tomorrow };
      const both = await Promise.all([
        api(cookies.accounts).post(`/${fresh}/commitments`, body),
        api(cookies.boss).post(`/${fresh}/commitments`, body),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(
        await prisma.paymentCommitment.count({ where: { invoiceId: fresh } }),
      ).toBe(1);
    });

    it('refuses more than what is owed, and an invoice that is not overdue, paid or void', async () => {
      const big = await invoice(own, -2, 10_000, 4_000);
      const over = await api(cookies.accounts).post(`/${big}/commitments`, {
        amountPaise: 6_001,
        promisedOn: tomorrow,
      });
      expect(over.status).toBe(400);
      const exact = await api(cookies.accounts).post(`/${big}/commitments`, {
        amountPaise: 6_000,
        promisedOn: today,
      });
      expect(exact.status, JSON.stringify(exact.body)).toBe(201);
      const body = { amountPaise: 100, promisedOn: tomorrow };
      for (const id of [
        await invoice(own, 0),
        await invoice(own, 5),
        await invoice(own, -9, 5_000, 5_000),
        await invoice(own, -9, 5_000, 0, 'VOID'),
      ]) {
        expect(
          (await api(cookies.accounts).post(`/${id}/commitments`, body)).status,
        ).toBe(409);
      }
    });

    it('hides it from another Manager (404) and lists it for the owner of the client', async () => {
      const path = `/${target}/commitments`;
      expect((await api(cookies.otherManager).get(path)).status).toBe(404);
      const res = await api(cookies.manager).get(path);
      expect(res.status).toBe(200);
      expect((res.body as { items: { id: string }[] }).items[0]?.id).toBe(
        commitmentId,
      );
      expect((await api(cookies.tl).get(path)).status).toBe(403);
      expect(
        (await api(cookies.boss).get(`/${randomUUID()}/commitments`)).status,
      ).toBe(404);
    });

    it('shows an open commitment on the list, filtered by focus', async () => {
      const list = (await api(cookies.boss).get(`?clientId=${own.id}`))
        .body as List;
      const row = list.items.find((r) => r.invoiceId === target);
      expect(row?.commitment).toMatchObject({
        id: commitmentId,
        amountPaise: 30_000,
        missed: false,
      });
      const ids = async (focus: string) =>
        (
          (await api(cookies.boss).get(`?clientId=${own.id}&focus=${focus}`))
            .body as List
        ).items.map((r) => r.invoiceId);
      expect(await ids('COMMITTED')).toContain(target);
      expect(await ids('NO_COMMITMENT')).not.toContain(target);
      expect(await ids('MISSED')).not.toContain(target);
    });

    it('marks a promise whose day has passed as missed, in the list and the count', async () => {
      const lapsed = await invoice(other, -30);
      await prisma.paymentCommitment.create({
        data: {
          invoiceId: lapsed,
          amountPaise: 500,
          promisedOn: toDbDate(addDays(today, -1)),
          createdById: accounts.id,
        },
      });
      const missed = (
        await api(cookies.boss).get(`?clientId=${other.id}&focus=MISSED`)
      ).body as List;
      expect(missed.items.map((r) => r.invoiceId)).toEqual([lapsed]);
      expect(missed.items[0]?.commitment?.missed).toBe(true);
      expect(missed.missedCount).toBe(1);
      const page = (
        await api(cookies.otherManager).get(`/${lapsed}/commitments`)
      ).body as { items: { missed: boolean }[] };
      expect(page.items[0]?.missed).toBe(true);
    });

    it('closes it once with who and when, and writes the log; a second close is 409', async () => {
      const path = `/${target}/commitments/${commitmentId}/close`;
      expect(
        (await api(cookies.manager).post(path, { outcome: 'KEPT' })).status,
      ).toBe(403);
      expect(
        (await api(cookies.accounts).post(path, { outcome: 'OPEN' })).status,
      ).toBe(400);
      const res = await api(cookies.accounts).post(path, {
        outcome: 'BROKEN',
        note: 'No answer',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'BROKEN',
        closeNote: 'No answer',
        closedBy: { id: accounts.id },
        missed: false,
      });
      expect((res.body as { closedAt: string }).closedAt).toBeTruthy();
      expect(
        (await api(cookies.boss).post(path, { outcome: 'KEPT' })).status,
      ).toBe(409);
      const log = await prisma.paymentCommitmentChange.findMany({
        where: { commitmentId },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => [l.fromStatus, l.toStatus])).toEqual([
        [null, 'OPEN'],
        ['OPEN', 'BROKEN'],
      ]);
      // A closed commitment frees the invoice for a new one.
      const next = await api(cookies.accounts).post(`/${target}/commitments`, {
        amountPaise: 2_000,
        promisedOn: tomorrow,
      });
      expect(next.status).toBe(201);
      const other404 = await api(cookies.boss).post(
        `/${target}/commitments/${randomUUID()}/close`,
        { outcome: 'KEPT' },
      );
      expect(other404.status).toBe(404);
      const wrongInvoice = await api(cookies.boss).post(
        `/${await invoice(own, -4)}/commitments/${commitmentId}/close`,
        { outcome: 'KEPT' },
      );
      expect(wrongInvoice.status).toBe(404);
    });

    it('can close a commitment after the invoice was paid in full', async () => {
      const paid = await invoice(own, -6, 10_000);
      const made = await api(cookies.accounts).post(`/${paid}/commitments`, {
        amountPaise: 10_000,
        promisedOn: tomorrow,
      });
      await prisma.invoice.update({
        where: { id: paid },
        data: { settledPaise: 10_000 },
      });
      const res = await api(cookies.accounts).post(
        `/${paid}/commitments/${(made.body as { id: string }).id}/close`,
        { outcome: 'KEPT' },
      );
      expect(res.status).toBe(200);
      expect((res.body as { status: string }).status).toBe('KEPT');
    });
  });

  describe('escalations', () => {
    let target: string;
    let escalationId: string;

    beforeAll(async () => {
      target = await invoice(own, -40);
    });

    it('lets Owner and Accounts raise one, never a Manager, and only on an overdue invoice', async () => {
      const body = { note: ' Third promise broken ' };
      for (const cookie of [cookies.manager, cookies.tl, cookies.recruiter]) {
        expect(
          (await api(cookie).post(`/${target}/escalations`, body)).status,
        ).toBe(403);
      }
      expect(
        (await api(cookies.accounts).post(`/${target}/escalations`, {})).status,
      ).toBe(400);
      expect(
        (
          await api(cookies.accounts).post(`/${target}/escalations`, {
            note: '   ',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api(cookies.accounts).post(
            `/${await invoice(own, 3)}/escalations`,
            body,
          )
        ).status,
      ).toBe(409);
      const res = await api(cookies.accounts).post(
        `/${target}/escalations`,
        body,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        invoiceId: target,
        status: 'OPEN',
        note: 'Third promise broken',
        raisedBy: { id: accounts.id },
        resolvedBy: null,
        resolutionNote: null,
      });
      escalationId = (res.body as { id: string }).id;
      expect(
        (await api(cookies.boss).post(`/${target}/escalations`, body)).status,
      ).toBe(409);
      const fresh = await invoice(own, -8);
      const both = await Promise.all([
        api(cookies.accounts).post(`/${fresh}/escalations`, body),
        api(cookies.boss).post(`/${fresh}/escalations`, body),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('shows it on the list and in the escalated focus and count', async () => {
      const res = (
        await api(cookies.manager).get(`?clientId=${own.id}&focus=ESCALATED`)
      ).body as List;
      expect(res.items.map((r) => r.invoiceId)).toContain(target);
      expect(
        res.items.find((r) => r.invoiceId === target)?.escalation?.id,
      ).toBe(escalationId);
      expect(res.escalatedCount).toBeGreaterThanOrEqual(2);
      const hidden = (await api(cookies.otherManager).get(`?focus=ESCALATED`))
        .body as List;
      expect(hidden.items.map((r) => r.invoiceId)).not.toContain(target);
      expect(
        (await api(cookies.otherManager).get(`/${target}/escalations`)).status,
      ).toBe(404);
      const read = await api(cookies.accounts).get(`/${target}/escalations`);
      expect((read.body as { total: number }).total).toBe(1);
    });

    it("lets the client's Manager and the Owner resolve it once, never Accounts or another Manager", async () => {
      const path = `/${target}/escalations/${escalationId}/resolve`;
      expect(
        (await api(cookies.accounts).post(path, { note: 'Done' })).status,
      ).toBe(403);
      expect(
        (await api(cookies.otherManager).post(path, { note: 'Done' })).status,
      ).toBe(404);
      expect((await api(cookies.manager).post(path, {})).status).toBe(400);
      const res = await api(cookies.manager).post(path, {
        note: 'Client agreed to pay on Friday',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'RESOLVED',
        resolutionNote: 'Client agreed to pay on Friday',
        resolvedBy: { id: manager.id },
      });
      expect(
        (await api(cookies.boss).post(path, { note: 'Again' })).status,
      ).toBe(409);
      const log = await prisma.collectionEscalationChange.findMany({
        where: { escalationId },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => [l.fromStatus, l.toStatus, l.changedById])).toEqual(
        [
          [null, 'OPEN', accounts.id],
          ['OPEN', 'RESOLVED', manager.id],
        ],
      );
      // Resolved, so the invoice can be escalated again.
      expect(
        (
          await api(cookies.accounts).post(`/${target}/escalations`, {
            note: 'Still unpaid',
          })
        ).status,
      ).toBe(201);
    });
  });

  describe('invoices that stop being overdue', () => {
    it('keeps a paid invoice with an open commitment listed, closable, and out of the overdue tiles', async () => {
      const id = await invoice(own, -6, 20_000);
      const made = await api(cookies.accounts).post(`/${id}/commitments`, {
        amountPaise: 20_000,
        promisedOn: tomorrow,
      });
      expect(made.status).toBe(201);
      const before = (await api(cookies.boss).get(`?clientId=${own.id}`))
        .body as List;
      await prisma.invoice.update({
        where: { id },
        data: { settledPaise: 20_000 },
      });
      const after = (
        await api(cookies.boss).get(`?clientId=${own.id}&pageSize=100`)
      ).body as List & { items: { standing: string }[] };
      const row = after.items.find((r) => r.invoiceId === id);
      expect(row).toMatchObject({
        standing: 'PAID',
        outstandingPaise: 0,
        commitment: { amountPaise: 20_000 },
      });
      expect(after.overdueCount).toBe(before.overdueCount - 1);
      expect(after.overduePaise).toBe(before.overduePaise - 20_000);
      // New follow-up on it is refused, closing is not.
      expect(
        (
          await api(cookies.accounts).post(`/${id}/escalations`, {
            note: 'late',
          })
        ).status,
      ).toBe(409);
      const closed = await api(cookies.accounts).post(
        `/${id}/commitments/${(made.body as { id: string }).id}/close`,
        { outcome: 'KEPT' },
      );
      expect(closed.status).toBe(200);
      const gone = (
        await api(cookies.boss).get(`?clientId=${own.id}&pageSize=100`)
      ).body as List;
      expect(gone.items.map((r) => r.invoiceId)).not.toContain(id);
    });

    it('keeps a void invoice with an open escalation listed (not yet due: 0 days), counted as escalated, resolvable', async () => {
      const id = await invoice(other, -4);
      const raised = await api(cookies.accounts).post(`/${id}/escalations`, {
        note: 'Chase',
      });
      expect(raised.status).toBe(201);
      await prisma.invoice.update({
        where: { id },
        data: { status: 'VOID', dueDate: toDbDate(addDays(today, 5)) },
      });
      const list = (
        await api(cookies.otherManager).get(
          `?clientId=${other.id}&pageSize=100`,
        )
      ).body as List & { items: { standing: string; daysOverdue: number }[] };
      const row = list.items.find((r) => r.invoiceId === id);
      expect(row).toMatchObject({
        standing: 'VOID',
        daysOverdue: 0,
        outstandingPaise: 0,
      });
      expect(list.escalatedCount).toBeGreaterThanOrEqual(1);
      const done = await api(cookies.otherManager).post(
        `/${id}/escalations/${(raised.body as { id: string }).id}/resolve`,
        { note: 'Voided' },
      );
      expect(done.status).toBe(200);
      const gone = (
        await api(cookies.otherManager).get(
          `?clientId=${other.id}&pageSize=100`,
        )
      ).body as List;
      expect(gone.items.map((r) => r.invoiceId)).not.toContain(id);
    });

    it('shows the Owner and Accounts the same set', async () => {
      const ids = async (cookie: string) =>
        (
          (await api(cookie).get(`?clientId=${own.id}&pageSize=100`))
            .body as List
        ).items.map((r) => r.invoiceId);
      expect(await ids(cookies.accounts)).toEqual(await ids(cookies.boss));
    });
  });

  describe('a live billing dispute (T-1174, D-935)', () => {
    it('marks the invoice disputed and refuses an escalation and a reminder until the dispute ends', async () => {
      const id = await invoice(own, -15);
      const dispute = await prisma.billingDispute.create({
        data: {
          invoiceId: id,
          kind: 'DISPUTE',
          reason: 'OTHER',
          amountPaise: 1000,
          description: 'Deepa disputes the rate',
          raisedById: accounts.id,
        },
        select: { id: true },
      });
      const row = async () =>
        (
          (await api(cookies.boss).get(`?clientId=${own.id}&pageSize=100`)).body
            .items as { invoiceId: string; disputed: boolean }[]
        ).find((r) => r.invoiceId === id);
      expect(await row()).toMatchObject({ disputed: true });
      const escalate = () =>
        api(cookies.accounts).post(`/${id}/escalations`, { note: 'Chase' });
      expect((await escalate()).status).toBe(409);
      expect(
        (
          await request(app.getHttpServer())
            .post(`/api/v1/invoices/${id}/remind`)
            .set('Cookie', cookies.accounts)
            .set('X-Requested-With', 'fetch')
        ).status,
      ).toBe(409);
      await prisma.billingDispute.update({
        where: { id: dispute.id },
        data: { status: 'WITHDRAWN' },
      });
      expect(await row()).toMatchObject({ disputed: false });
      expect((await escalate()).status).toBe(201);
    });
  });

  describe('promised day horizon', () => {
    it('accepts a day 365 ahead and refuses 366', async () => {
      const id = await invoice(own, -2, 100_000);
      const far = await api(cookies.accounts).post(`/${id}/commitments`, {
        amountPaise: 1_000,
        promisedOn: addDays(today, 366),
      });
      expect(far.status).toBe(400);
      const last = await api(cookies.accounts).post(`/${id}/commitments`, {
        amountPaise: 1_000,
        promisedOn: addDays(today, 365),
      });
      expect(last.status, JSON.stringify(last.body)).toBe(201);
    });
  });

  describe('escalation notices', () => {
    it("tells the Owner and the client's Manager, never the person who raised it", async () => {
      const id = await invoice(own, -12);
      // Only this file's people are counted: other files add and delete escalation notices meanwhile (T-1932).
      const mine = () =>
        prisma.notification.count({
          where: { kind: 'COLLECTION_ESCALATED', userId: { in: userIds } },
        });
      const before = await mine();
      const res = await api(cookies.accounts).post(`/${id}/escalations`, {
        note: 'Hand over',
      });
      expect(res.status).toBe(201);
      const rows = await prisma.notification.findMany({
        where: {
          kind: 'COLLECTION_ESCALATED',
          message: { contains: own.name },
          createdAt: { gte: new Date(Date.now() - 60_000) },
        },
        select: { userId: true },
      });
      const to = rows.map((r) => r.userId);
      expect(to).toContain(boss.id);
      expect(to).toContain(manager.id);
      expect(to).not.toContain(accounts.id);
      expect(to).not.toContain(otherManager.id);
      expect(await mine()).toBeGreaterThan(before);
    });

    it('writes none when the raise is refused', async () => {
      const id = await invoice(own, 4);
      const before = await prisma.notification.count({
        where: { kind: 'COLLECTION_ESCALATED', userId: manager.id },
      });
      expect(
        (await api(cookies.accounts).post(`/${id}/escalations`, { note: 'x' }))
          .status,
      ).toBe(409);
      expect(
        await prisma.notification.count({
          where: { kind: 'COLLECTION_ESCALATED', userId: manager.id },
        }),
      ).toBe(before);
    });
  });

  it('keeps the CHECKs: an open row has no close columns and a closed one has them', async () => {
    const id = await invoice(own, -2);
    await expect(
      prisma.paymentCommitment.create({
        data: {
          invoiceId: id,
          amountPaise: 100,
          promisedOn: toDbDate(tomorrow),
          status: 'KEPT',
          createdById: boss.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.paymentCommitment.create({
        data: {
          invoiceId: id,
          amountPaise: 0,
          promisedOn: toDbDate(tomorrow),
          createdById: boss.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.collectionEscalation.create({
        data: {
          invoiceId: id,
          note: 'x',
          status: 'RESOLVED',
          raisedById: boss.id,
        },
      }),
    ).rejects.toThrow();
  });
});
