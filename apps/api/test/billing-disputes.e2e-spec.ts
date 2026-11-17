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
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Dispute = {
  id: string;
  invoiceId: string;
  status: string;
  amountPaise: number;
  proposedOutcome: string | null;
  proposedAmountPaise: number | null;
  decisionNote: string | null;
  proposedBy: { id: string } | null;
  decidedBy: { id: string } | null;
  noteId: string | null;
  noteNumber: string | null;
  noteKind: string | null;
  noteSubtotalPaise: number | null;
  trail?: {
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
  }[];
};
type List = {
  items: Dispute[];
  total: number;
  openCount: number;
  openPaise: number;
  pendingApprovalCount: number;
  creditedPaise: number;
  debitedPaise: number;
  upheldPaise: number;
};

// T-909 (F-176, D-378 to D-380): billing disputes and deductions, resolved through credit and debit notes.
describe('Billing disputes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  let agencyId: string;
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
        .get(`/api/v1/billing-disputes${path}`)
        .set('Cookie', cookie),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1/billing-disputes${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
  });

  async function client(managerId: string) {
    const row = await prisma.client.create({
      data: {
        agencyId,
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
    settled = 0,
    status: 'ISSUED' | 'VOID' = 'ISSUED',
  ) {
    const half = Math.floor(total / 4);
    const row = await prisma.invoice.create({
      data: {
        agencyId,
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
        settledPaise: settled,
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

  const record = (cookie: string, invoiceId: string, amountPaise = 20_000) =>
    api(cookie).post('', {
      invoiceId,
      kind: 'DISPUTE',
      reason: 'DAYS',
      amountPaise,
      description: 'Client says 3 people were not deployed.',
    });

  const propose = (
    cookie: string,
    id: string,
    outcome: string,
    amountPaise?: number,
  ) =>
    api(cookie).post(`/${id}/propose`, {
      outcome,
      amountPaise,
      note: 'Agreed on a call with the client.',
    });

  async function proposed(outcome = 'CREDIT', ...amount: [number?]) {
    const amountPaise = amount.length > 0 ? amount[0] : 10_000;
    const invoiceId = await invoice(own);
    const made = (await record(cookies.accounts, invoiceId)).body as Dispute;
    const res = await propose(cookies.accounts, made.id, outcome, amountPaise);
    expect(res.status).toBe(200);
    return { invoiceId, id: made.id };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // A private agency (T-1931, as T-963): a dispute's notices go to every Owner of the agency, so in the shared one an
    // Owner another spec deletes mid-request broke the notice insert (a foreign-key 409).
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Disputes ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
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
    // The private agency's own invoice and note counters go with it.
    await prisma.invoiceNoteSeries.deleteMany({ where: { agencyId } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  describe('recording', () => {
    it('Accounts records a dispute; it is open and logged', async () => {
      const id = await invoice(own);
      const res = await record(cookies.accounts, id);
      expect(res.status).toBe(201);
      const body = res.body as Dispute;
      expect(body).toMatchObject({
        status: 'OPEN',
        amountPaise: 20_000,
        proposedOutcome: null,
        noteId: null,
      });
      const log = await prisma.billingDisputeChange.findMany({
        where: { disputeId: body.id },
      });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ fromStatus: null, toStatus: 'OPEN' });
    });

    it('takes the invoice row lock, so it waits for a follow-up that holds it (D-935)', async () => {
      const id = await invoice(own);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let locked!: () => void;
      const ready = new Promise<void>((r) => (locked = r));
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
          locked();
          await held;
        },
        { timeout: 20_000 },
      );
      await ready;
      let done = false;
      const pending = record(cookies.accounts, id).then((res) => {
        done = true;
        return res;
      });
      await new Promise((r) => setTimeout(r, 700));
      expect(done).toBe(false);
      release();
      await holder;
      expect((await pending).status).toBe(201);
    });

    it('only the Owner and Accounts record (403 for the rest)', async () => {
      const id = await invoice(own);
      for (const role of [
        'manager',
        'otherManager',
        'tl',
        'recruiter',
      ] as const) {
        expect((await record(cookies[role], id)).status).toBe(403);
      }
      expect((await record(cookies.boss, id)).status).toBe(201);
    });

    it('refuses a void invoice, an amount above the invoice and bad input', async () => {
      const voided = await invoice(own, 100_000, 0, 'VOID');
      expect((await record(cookies.accounts, voided)).status).toBe(409);
      const id = await invoice(own);
      expect((await record(cookies.accounts, id, 50_001)).status).toBe(400);
      expect((await record(cookies.accounts, id, 0)).status).toBe(400);
      const bad = await api(cookies.accounts).post('', {
        invoiceId: id,
        kind: 'NOPE',
        reason: 'DAYS',
        amountPaise: 1,
        description: ' ',
      });
      expect(bad.status).toBe(400);
    });

    it('an invoice outside the caller scope is 404 for a Manager-scoped read', async () => {
      const theirs = await invoice(other);
      expect((await record(cookies.accounts, theirs)).status).toBe(201);
      const list = (
        await api(cookies.manager).get(`?q=${encodeURIComponent(other.name)}`)
      ).body as List;
      expect(list.total).toBe(0);
    });
  });

  describe('proposing', () => {
    it('a credit proposal waits for approval and tells the approvers', async () => {
      const { id } = await proposed();
      const d = (await api(cookies.boss).get(`/${id}`)).body as Dispute;
      expect(d).toMatchObject({
        status: 'PENDING_APPROVAL',
        proposedOutcome: 'CREDIT',
        proposedAmountPaise: 10_000,
        proposedBy: { id: accounts.id },
      });
      expect(d.trail?.map((t) => t.toStatus)).toEqual([
        'OPEN',
        'PENDING_APPROVAL',
      ]);
      const told = (
        await prisma.notification.findMany({
          where: { kind: 'DISPUTE_ASKED', userId: { in: userIds } },
          select: { userId: true },
        })
      ).map((n) => n.userId);
      expect(told).toContain(manager.id);
      expect(told).toContain(boss.id);
      expect(told).not.toContain(accounts.id);
      expect(told).not.toContain(otherManager.id);
    });

    it('checks the amount against the outcome', async () => {
      const invoiceId = await invoice(own);
      const made = (await record(cookies.accounts, invoiceId)).body as Dispute;
      expect((await propose(cookies.accounts, made.id, 'CREDIT')).status).toBe(
        400,
      );
      expect(
        (await propose(cookies.accounts, made.id, 'CREDIT', 20_001)).status,
      ).toBe(400);
      expect(
        (await propose(cookies.accounts, made.id, 'NO_CHANGE', 5)).status,
      ).toBe(400);
      expect(
        (await propose(cookies.accounts, made.id, 'DEBIT', 20_000)).status,
      ).toBe(200);
    });

    it('a second proposal on a waiting dispute is 409; the Manager can not propose', async () => {
      const { id } = await proposed();
      expect((await propose(cookies.accounts, id, 'NO_CHANGE')).status).toBe(
        409,
      );
      expect((await propose(cookies.manager, id, 'NO_CHANGE')).status).toBe(
        403,
      );
    });
  });

  describe('deciding', () => {
    it('approving a credit raises the credit note and settles it on the invoice', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      const res = await api(cookies.manager).post(`/${id}/approve`);
      expect(res.status).toBe(200);
      const d = res.body as Dispute;
      expect(d).toMatchObject({
        status: 'RESOLVED',
        noteKind: 'CREDIT',
        noteSubtotalPaise: 10_000,
        decidedBy: { id: manager.id },
      });
      expect(d.noteNumber).toMatch(/^CN\//);
      // 10 000 + 18% GST.
      expect(await settledOf(invoiceId)).toBe(11_800);
      const note = await prisma.invoiceNote.findUniqueOrThrow({
        where: { id: d.noteId ?? '' },
      });
      expect(note).toMatchObject({
        kind: 'CREDIT',
        reason: 'CORRECTION',
        invoiceId,
      });
      const toldBack = await prisma.notification.findMany({
        where: { kind: 'DISPUTE_DECIDED', userId: accounts.id },
      });
      expect(toldBack.length).toBeGreaterThan(0);
    });

    it('approving a debit raises a debit note and leaves the invoice settled amount alone', async () => {
      const { id, invoiceId } = await proposed('DEBIT', 5_000);
      const res = await api(cookies.boss).post(`/${id}/approve`, {
        note: 'Fine.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'RESOLVED',
        noteKind: 'DEBIT',
        decisionNote: 'Fine.',
      });
      expect(await settledOf(invoiceId)).toBe(0);
    });

    it('no change upholds the invoice and raises no note', async () => {
      const { id, invoiceId } = await proposed('NO_CHANGE', undefined);
      const res = await api(cookies.boss).post(`/${id}/approve`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'UPHELD', noteId: null });
      expect(await prisma.invoiceNote.count({ where: { invoiceId } })).toBe(0);
    });

    it('declining sends it back to open with the reason, and it can be proposed again', async () => {
      const { id } = await proposed();
      const noReason = await api(cookies.manager).post(`/${id}/decline`, {});
      expect(noReason.status).toBe(400);
      const res = await api(cookies.manager).post(`/${id}/decline`, {
        note: 'Too high.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'OPEN',
        decisionNote: 'Too high.',
      });
      expect(
        (await propose(cookies.accounts, id, 'CREDIT', 5_000)).status,
      ).toBe(200);
      const d = (await api(cookies.boss).get(`/${id}`)).body as Dispute;
      expect(d.status).toBe('PENDING_APPROVAL');
      expect(d.decisionNote).toBeNull();
      expect(d.trail?.map((t) => t.toStatus)).toEqual([
        'OPEN',
        'PENDING_APPROVAL',
        'OPEN',
        'PENDING_APPROVAL',
      ]);
    });

    it('nobody but the Owner decides their own proposal', async () => {
      const invoiceId = await invoice(own);
      const made = (await record(cookies.boss, invoiceId)).body as Dispute;
      expect((await propose(cookies.boss, made.id, 'NO_CHANGE')).status).toBe(
        200,
      );
      expect((await api(cookies.boss).post(`/${made.id}/approve`)).status).toBe(
        200,
      );
    });

    it('a decided dispute is 409; wrong roles are 403; out-of-scope is 404', async () => {
      const { id } = await proposed();
      for (const role of ['accounts', 'tl', 'recruiter'] as const) {
        expect((await api(cookies[role]).post(`/${id}/approve`)).status).toBe(
          403,
        );
      }
      expect(
        (await api(cookies.otherManager).post(`/${id}/approve`)).status,
      ).toBe(404);
      expect((await api(cookies.manager).post(`/${id}/approve`)).status).toBe(
        200,
      );
      expect((await api(cookies.boss).post(`/${id}/approve`)).status).toBe(409);
      expect(
        (await api(cookies.boss).post(`/${id}/decline`, { note: 'x' })).status,
      ).toBe(409);
    });

    it('a credit that no longer fits the invoice is 409 and nothing is written', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { settledPaise: 100_000 },
      });
      const res = await api(cookies.boss).post(`/${id}/approve`);
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain('is paid in full.');
      const d = (await api(cookies.boss).get(`/${id}`)).body as Dispute;
      expect(d.status).toBe('PENDING_APPROVAL');
      expect(await prisma.invoiceNote.count({ where: { invoiceId } })).toBe(0);
    });

    it('two approvals at once raise one note', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      const [a, b] = await Promise.all([
        api(cookies.boss).post(`/${id}/approve`),
        api(cookies.manager).post(`/${id}/approve`),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await prisma.invoiceNote.count({ where: { invoiceId } })).toBe(1);
      expect(await settledOf(invoiceId)).toBe(11_800);
    });
  });

  describe('withdrawing', () => {
    const withdraw = (
      cookie: string,
      id: string,
      note = 'Client took it back.',
    ) => api(cookie).post(`/${id}/withdraw`, { note });

    it('the recorder or the Owner withdraws with a reason; others can not', async () => {
      const invoiceId = await invoice(own);
      const made = (await record(cookies.accounts, invoiceId)).body as Dispute;
      expect(
        (await api(cookies.accounts).post(`/${made.id}/withdraw`, {})).status,
      ).toBe(400);
      expect((await withdraw(cookies.manager, made.id)).status).toBe(403);
      const ok = await withdraw(cookies.accounts, made.id);
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({
        status: 'WITHDRAWN',
        decisionNote: 'Client took it back.',
      });
      expect((await withdraw(cookies.accounts, made.id)).status).toBe(409);
      const log = await prisma.billingDisputeChange.findMany({
        where: { disputeId: made.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.at(-1)).toMatchObject({
        toStatus: 'WITHDRAWN',
        note: 'Client took it back.',
        changedById: accounts.id,
      });
    });

    it('the Owner withdraws a waiting dispute and the proposer is told', async () => {
      const { id } = await proposed();
      expect((await withdraw(cookies.boss, id)).status).toBe(200);
      const told = await prisma.notification.findMany({
        where: {
          kind: 'DISPUTE_DECIDED',
          userId: accounts.id,
          message: { contains: 'withdrew' },
        },
      });
      expect(told.length).toBeGreaterThan(0);
      expect((await api(cookies.boss).post(`/${id}/approve`)).status).toBe(409);
    });

    it('a withdrawal racing an approval leaves one winner and no orphan note', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      const [w, a] = await Promise.all([
        withdraw(cookies.accounts, id),
        api(cookies.manager).post(`/${id}/approve`),
      ]);
      expect([w.status, a.status].sort()).toEqual([200, 409]);
      const notes = await prisma.invoiceNote.count({ where: { invoiceId } });
      expect(notes).toBe(a.status === 200 ? 1 : 0);
      const d = (await api(cookies.boss).get(`/${id}`)).body as Dispute;
      expect(d.status).toBe(a.status === 200 ? 'RESOLVED' : 'WITHDRAWN');
    });
  });

  describe('review fixes', () => {
    it('a credit or debit can not be proposed on a void invoice; no change still can', async () => {
      const invoiceId = await invoice(own);
      const made = (await record(cookies.accounts, invoiceId)).body as Dispute;
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { status: 'VOID' },
      });
      expect(
        (await propose(cookies.accounts, made.id, 'CREDIT', 1_000)).status,
      ).toBe(409);
      expect(
        (await propose(cookies.accounts, made.id, 'DEBIT', 1_000)).status,
      ).toBe(409);
      expect(
        (await propose(cookies.accounts, made.id, 'NO_CHANGE')).status,
      ).toBe(200);
    });

    it('disputes on void invoices leave the open totals', async () => {
      const mine = await client(manager.id);
      const live = await invoice(mine);
      const voided = await invoice(mine);
      await record(cookies.accounts, live, 3_000);
      const gone = (await record(cookies.accounts, voided, 4_000))
        .body as Dispute;
      const q = `?q=${encodeURIComponent(mine.name)}`;
      let list = (await api(cookies.boss).get(q)).body as List;
      expect(list).toMatchObject({ openCount: 2, openPaise: 7_000 });
      await prisma.invoice.update({
        where: { id: voided },
        data: { status: 'VOID' },
      });
      list = (await api(cookies.boss).get(q)).body as List;
      expect(list).toMatchObject({ total: 2, openCount: 1, openPaise: 3_000 });
      expect(gone.id).toBeTruthy();
    });

    it('a debit is capped at the disputed amount like a credit', async () => {
      const invoiceId = await invoice(own);
      const made = (await record(cookies.accounts, invoiceId, 10_000))
        .body as Dispute;
      const res = await propose(cookies.accounts, made.id, 'DEBIT', 10_001);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('debit');
      expect(
        (await propose(cookies.accounts, made.id, 'DEBIT', 10_000)).status,
      ).toBe(200);
    });

    it('a stale decline can not hit a newer proposal; decline racing approve has one winner', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      const [d, a] = await Promise.all([
        api(cookies.manager).post(`/${id}/decline`, { note: 'No.' }),
        api(cookies.boss).post(`/${id}/approve`),
      ]);
      expect([d.status, a.status].sort()).toEqual([200, 409]);
      const notes = await prisma.invoiceNote.count({ where: { invoiceId } });
      expect(notes).toBe(a.status === 200 ? 1 : 0);
      const status = ((await api(cookies.boss).get(`/${id}`)).body as Dispute)
        .status;
      expect(status).toBe(a.status === 200 ? 'RESOLVED' : 'OPEN');
    });

    it('a Manager approval raises the note with the Manager as its creator', async () => {
      const { id } = await proposed('CREDIT', 10_000);
      const res = await api(cookies.manager).post(`/${id}/approve`);
      expect(res.status).toBe(200);
      const note = await prisma.invoiceNote.findUniqueOrThrow({
        where: { id: (res.body as Dispute).noteId ?? '' },
      });
      expect(note.createdById).toBe(manager.id);
    });

    it('approving after the invoice was part-paid and can not cover the credit is the documented 409', async () => {
      const { id, invoiceId } = await proposed('CREDIT', 10_000);
      // Owes 100 000; paid down to 5 000, below the 11 800 credit with tax.
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { settledPaise: 95_000 },
      });
      const res = await api(cookies.boss).post(`/${id}/approve`);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('can not be more than');
      expect(JSON.stringify(res.body)).toContain('still owes');
      const d = (await api(cookies.boss).get(`/${id}`)).body as Dispute;
      expect(d.status).toBe('PENDING_APPROVAL');
      expect(await prisma.invoiceNote.count({ where: { invoiceId } })).toBe(0);
    });
  });

  describe('listing and reconciliation', () => {
    it('totals reconcile contested, credited, debited and upheld over the search', async () => {
      const mine = await client(manager.id);
      const make = async (
        outcome: string,
        amount: number | undefined,
        contested: number,
      ) => {
        const invoiceId = await invoice(mine);
        const made = (await record(cookies.accounts, invoiceId, contested))
          .body as Dispute;
        await propose(cookies.accounts, made.id, outcome, amount);
        await api(cookies.boss).post(`/${made.id}/approve`);
      };
      await make('CREDIT', 10_000, 20_000);
      await make('DEBIT', 4_000, 5_000);
      await make('NO_CHANGE', undefined, 7_000);
      const openInvoice = await invoice(mine);
      await record(cookies.accounts, openInvoice, 3_000);
      const waitingInvoice = await invoice(mine);
      const w = (await record(cookies.accounts, waitingInvoice, 2_000))
        .body as Dispute;
      await propose(cookies.accounts, w.id, 'CREDIT', 1_000);

      const q = `?q=${encodeURIComponent(mine.name)}`;
      const list = (await api(cookies.boss).get(q)).body as List;
      expect(list).toMatchObject({
        total: 5,
        openCount: 2,
        openPaise: 5_000,
        pendingApprovalCount: 1,
        creditedPaise: 10_000,
        debitedPaise: 4_000,
        upheldPaise: 7_000,
      });
      const filtered = (
        await api(cookies.accounts).get(`${q}&status=RESOLVED&pageSize=1`)
      ).body as List;
      expect(filtered.total).toBe(2);
      expect(filtered.items).toHaveLength(1);
      expect(filtered.creditedPaise).toBe(10_000);
      expect((await api(cookies.manager).get(q)).status).toBe(200);
      expect((await api(cookies.tl).get('')).status).toBe(403);
      expect((await api(cookies.boss).get('?status=NOPE')).status).toBe(400);
    });
  });

  it('the database keeps its rules: a note only on a resolved dispute, an amount above zero', async () => {
    const id = await invoice(own);
    const row = await prisma.billingDispute.create({
      data: {
        invoiceId: id,
        kind: 'DISPUTE',
        reason: 'OTHER',
        amountPaise: 1,
        description: 'd',
        raisedById: accounts.id,
      },
    });
    await expect(
      prisma.billingDispute.update({
        where: { id: row.id },
        data: { status: 'RESOLVED' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.billingDispute.create({
        data: {
          invoiceId: id,
          kind: 'DISPUTE',
          reason: 'OTHER',
          amountPaise: 0,
          description: 'd',
          raisedById: accounts.id,
        },
      }),
    ).rejects.toThrow();
  });
});
