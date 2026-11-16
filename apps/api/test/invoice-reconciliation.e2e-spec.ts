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

type Recon = {
  invoiceId: string;
  number: string;
  status: string;
  billedPaise: number;
  creditedPaise: number;
  paidPaise: number;
  voidedPaise: number;
  owedPaise: number;
  debitNotesPaise: number;
  debitOwedPaise: number;
  disputeCount: number;
  contestedPaise: number;
  openCount: number;
  openPaise: number;
  pendingApprovalCount: number;
  disputeCreditedPaise: number;
  disputeDebitedPaise: number;
  upheldPaise: number;
  disputes: {
    id: string;
    status: string;
    amountPaise: number;
    noteNumber: string | null;
  }[];
  disputesTotal: number;
  notes: {
    id: string;
    number: string;
    kind: string;
    totalPaise: number;
    disputeId: string | null;
    paidAt: string | null;
  }[];
  notesTotal: number;
};

// T-1171 (F-176, D-590): one invoice's reconciliation, read through the same totals as the Disputes tab.
describe('Invoice reconciliation (e2e)', () => {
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

  const call = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (cookie: string, path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const reconciliation = (cookie: string, id: string) =>
    call(cookie, `/invoices/${id}/reconciliation`);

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

  async function invoice(
    owner: { id: string; name: string },
    total = 100_000,
    settled = 0,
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
        settledPaise: settled,
        status,
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  async function dispute(invoiceId: string, amountPaise: number) {
    const res = await send(cookies.accounts, '/billing-disputes', {
      invoiceId,
      kind: 'DISPUTE',
      reason: 'DAYS',
      amountPaise,
      description: 'Client says 3 people were not deployed.',
    });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  }

  async function resolve(
    id: string,
    outcome: 'CREDIT' | 'DEBIT' | 'NO_CHANGE',
    amountPaise?: number,
  ) {
    const proposed = await send(
      cookies.accounts,
      `/billing-disputes/${id}/propose`,
      {
        outcome,
        amountPaise,
        note: 'Agreed on a call with the client.',
      },
    );
    expect(proposed.status).toBe(200);
    const approved = await send(
      cookies.boss,
      `/billing-disputes/${id}/approve`,
      {},
    );
    expect(approved.status).toBe(200);
  }

  const adds = (r: Recon) =>
    r.billedPaise - r.creditedPaise - r.paidPaise - r.voidedPaise;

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
  });

  afterAll(async () => {
    const mine = { invoiceId: { in: invoiceIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.billingDisputeChange.deleteMany({ where: { dispute: mine } });
    await prisma.billingDispute.deleteMany({ where: mine });
    await prisma.invoiceNote.deleteMany({ where: mine });
    await prisma.invoiceWriteOff.deleteMany({ where: mine });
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

  it('an invoice with disputes: partly upheld and credited figures add up to what it owes', async () => {
    // 100,000 billed, 20,000 already paid.
    const id = await invoice(own, 100_000, 20_000);
    const credited = await dispute(id, 20_000);
    await resolve(credited, 'CREDIT', 10_000); // credit note: 10,000 + 18% = 11,800
    const upheld = await dispute(id, 5_000);
    await resolve(upheld, 'NO_CHANGE');
    const debited = await dispute(id, 5_000);
    await resolve(debited, 'DEBIT', 4_000); // debit note: 4,000 + 18% = 4,720
    await dispute(id, 3_000); // still open
    const withdrawn = await dispute(id, 9_000);
    expect(
      (
        await send(
          cookies.accounts,
          `/billing-disputes/${withdrawn}/withdraw`,
          { note: 'Raised on the wrong invoice.' },
        )
      ).status,
    ).toBe(200);
    // A credit note raised on its own counts in the bridge but belongs to no dispute.
    const direct = await send(cookies.accounts, '/invoice-notes', {
      invoiceId: id,
      kind: 'CREDIT',
      reason: 'CORRECTION',
      amountPaise: 1_000,
      description: 'Rounding correction.',
    });
    expect(direct.status).toBe(201);

    const res = await reconciliation(cookies.accounts, id);
    expect(res.status).toBe(200);
    const body = res.body as Recon;
    expect(body).toMatchObject({
      invoiceId: id,
      status: 'ISSUED',
      billedPaise: 100_000,
      creditedPaise: 11_800 + 1_180,
      paidPaise: 20_000,
      voidedPaise: 0,
      owedPaise: 100_000 - 20_000 - 11_800 - 1_180,
      debitNotesPaise: 4_720,
      debitOwedPaise: 4_720,
      disputeCount: 4,
      contestedPaise: 20_000 + 5_000 + 5_000 + 3_000,
      openCount: 1,
      openPaise: 3_000,
      pendingApprovalCount: 0,
      disputeCreditedPaise: 10_000,
      disputeDebitedPaise: 4_000,
      upheldPaise: 5_000,
      disputesTotal: 5,
      notesTotal: 3,
    });
    expect(adds(body)).toBe(body.owedPaise);

    // The owed figure is the invoice's own outstanding, not a second calculation.
    const detail = (await call(cookies.accounts, `/invoices/${id}`)).body as {
      outstandingPaise: number;
    };
    expect(body.owedPaise).toBe(detail.outstandingPaise);

    // The disputes, and the notes they raised.
    expect(body.disputes.map((d) => d.status).sort()).toEqual([
      'OPEN',
      'RESOLVED',
      'RESOLVED',
      'UPHELD',
      'WITHDRAWN',
    ]);
    const resolvedWithNote = body.disputes.filter((d) => d.noteNumber !== null);
    expect(resolvedWithNote).toHaveLength(2);
    const byNumber = new Map(body.notes.map((n) => [n.number, n]));
    for (const d of resolvedWithNote) {
      expect(byNumber.get(d.noteNumber as string)?.disputeId).toBe(d.id);
    }
    expect(body.notes.filter((n) => n.disputeId === null)).toHaveLength(1);

    // The dispute figures are the Disputes tab's, for the same invoice.
    const list = (await call(cookies.boss, `/billing-disputes?invoiceId=${id}`))
      .body as {
      contestedPaise: number;
      creditedPaise: number;
      debitedPaise: number;
      upheldPaise: number;
      openPaise: number;
    };
    expect(list).toMatchObject({
      contestedPaise: body.contestedPaise,
      creditedPaise: body.disputeCreditedPaise,
      debitedPaise: body.disputeDebitedPaise,
      upheldPaise: body.upheldPaise,
      openPaise: body.openPaise,
    });

    // Once the client pays the debit notes, nothing is owed on them; the bridge and the total do not move (T-1465).
    await prisma.invoiceNote.updateMany({
      where: { invoiceId: id, kind: 'DEBIT' },
      data: { paidAt: new Date(), paidById: accounts.id },
    });
    const paid = (await reconciliation(cookies.accounts, id)).body as Recon;
    expect(paid).toMatchObject({
      debitNotesPaise: 4_720,
      debitOwedPaise: 0,
      owedPaise: body.owedPaise,
    });
    expect(
      paid.notes.filter((n) => n.kind === 'DEBIT').every((n) => n.paidAt),
    ).toBe(true);
  });

  it('an invoice with no disputes owes what is left after payments', async () => {
    const id = await invoice(own, 50_000, 10_000);
    const res = await reconciliation(cookies.manager, id);
    expect(res.status).toBe(200);
    const body = res.body as Recon;
    expect(body).toMatchObject({
      billedPaise: 50_000,
      creditedPaise: 0,
      paidPaise: 10_000,
      owedPaise: 40_000,
      debitNotesPaise: 0,
      disputeCount: 0,
      contestedPaise: 0,
      disputesTotal: 0,
      notesTotal: 0,
      disputes: [],
      notes: [],
    });
    expect(adds(body)).toBe(40_000);
  });

  it('a void invoice still adds up, to nothing owed', async () => {
    const id = await invoice(own, 50_000, 0, 'VOID');
    const body = (await reconciliation(cookies.boss, id)).body as Recon;
    expect(body).toMatchObject({
      status: 'VOID',
      voidedPaise: 50_000,
      owedPaise: 0,
    });
    expect(adds(body)).toBe(0);
  });

  it('an invoice settled by a cancellation credit note owes nothing and paid nothing', async () => {
    const id = await invoice(own, 100_000, 0);
    const res = await send(cookies.accounts, '/invoice-notes', {
      invoiceId: id,
      kind: 'CREDIT',
      reason: 'CANCELLATION',
      description: 'Placement cancelled by the client.',
    });
    expect(res.status).toBe(201);
    const body = (await reconciliation(cookies.accounts, id)).body as Recon;
    expect(body).toMatchObject({
      billedPaise: 100_000,
      creditedPaise: 100_000,
      paidPaise: 0,
      voidedPaise: 0,
      owedPaise: 0,
      notesTotal: 1,
      disputeCount: 0,
    });
    expect(adds(body)).toBe(0);
  });

  it('paid covers everything settled that is not a credit note, a write-off included', async () => {
    // 100,000 billed; 30,000 settled by an approved write-off of 10,000 and 20,000 of payments and TDS.
    const id = await invoice(own, 100_000, 30_000);
    await prisma.invoiceWriteOff.create({
      data: {
        invoiceId: id,
        amountPaise: 10_000,
        reason: 'Client is closing down.',
        status: 'APPROVED',
        requestedById: accounts.id,
        decidedById: boss.id,
        decidedAt: new Date(),
      },
    });
    const body = (await reconciliation(cookies.boss, id)).body as Recon;
    expect(body).toMatchObject({
      creditedPaise: 0,
      paidPaise: 30_000,
      owedPaise: 70_000,
    });
    expect(adds(body)).toBe(70_000);
    const detail = (await call(cookies.boss, `/invoices/${id}`)).body as {
      outstandingPaise: number;
    };
    expect(body.owedPaise).toBe(detail.outstandingPaise);
  });

  it('lists the latest 50 disputes while the figures and the total cover them all', async () => {
    const id = await invoice(own, 100_000);
    await prisma.billingDispute.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({
        invoiceId: id,
        kind: 'DISPUTE' as const,
        reason: 'OTHER' as const,
        amountPaise: 1_000,
        description: `Deepa dispute ${i}`,
        raisedById: accounts.id,
      })),
    });
    const body = (await reconciliation(cookies.boss, id)).body as Recon;
    expect(body.disputes).toHaveLength(50);
    expect(body.disputesTotal).toBe(55);
    expect(body.disputeCount).toBe(55);
    expect(body.contestedPaise).toBe(55_000);
    expect(body.openCount).toBe(55);
    expect(body.openPaise).toBe(55_000);
  });

  it('the Owner and Accounts read any invoice; a Manager only their clients', async () => {
    const id = await invoice(own);
    expect((await reconciliation(cookies.boss, id)).status).toBe(200);
    expect((await reconciliation(cookies.accounts, id)).status).toBe(200);
    expect((await reconciliation(cookies.manager, id)).status).toBe(200);
  });

  it('refuses out of scope access: another Manager gets 404, a TL or Recruiter 403, a bad or unknown id 400 or 404', async () => {
    const id = await invoice(own);
    expect((await reconciliation(cookies.otherManager, id)).status).toBe(404);
    expect((await reconciliation(cookies.tl, id)).status).toBe(403);
    expect((await reconciliation(cookies.recruiter, id)).status).toBe(403);
    expect((await reconciliation(cookies.boss, 'not-a-uuid')).status).toBe(400);
    expect((await reconciliation(cookies.boss, randomUUID())).status).toBe(404);
    expect(
      (
        await request(app.getHttpServer()).get(
          `/api/v1/invoices/${id}/reconciliation`,
        )
      ).status,
    ).toBe(401);
  });
});
