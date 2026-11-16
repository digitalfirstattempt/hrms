import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { gstSplit } from './../src/invoices/gst.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type PreviewNote = {
  id: string;
  number: string;
  kind: string;
  amountPaise: number;
  included: boolean;
};

// T-1073 (D-1160): credit and debit notes carried onto the next staffing invoice, once.
describe('Carry notes onto a staffing invoice (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let accounts: TestUser;
  let cookies: Record<'boss' | 'accounts', string>;
  const clientIds: string[] = [];
  const invoiceIds: string[] = [];
  const today = indiaDay(new Date());

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  async function staffingClient() {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Carry ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId: client.id,
        userId: user.id,
        createdById: boss.id,
        site: 'Pune',
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    await prisma.payslip.create({
      data: {
        userId: user.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 50_000,
        employerContributionsPaise: 120_000,
      },
    });
    await prisma.deploymentTimesheet.create({
      data: {
        deploymentId: deployment.id,
        month: MONTH_DATE,
        status: 'CLIENT_APPROVED',
        verifiedAt: new Date(),
        verifiedById: boss.id,
        approverName: 'Deepa client',
        approvedOn: day('2026-08-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });
    return client;
  }

  /** An issued earlier invoice of the client, 118,000 paise with GST, settled by `settled`. */
  async function earlier(client: { id: string; name: string }, settled = 0) {
    const gst = gstSplit(100_000, 18, false);
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(addDays(today, -40)),
        clientId: client.id,
        clientName: client.name,
        clientGstin: GSTIN,
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -40)),
        dueDate: toDbDate(addDays(today, -10)),
        subtotalPaise: 100_000,
        gstRatePercent: 18,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalPaise: gst.totalPaise,
        settledPaise: settled,
        status: 'ISSUED',
        createdById: boss.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  const note = (invoiceId: string, body: object) =>
    post(cookies.accounts, '/invoice-notes', {
      invoiceId,
      reason: 'CORRECTION',
      description: 'Rate corrected after the client agreed.',
      ...body,
    });
  const settledOf = async (id: string) =>
    (await prisma.invoice.findUniqueOrThrow({ where: { id } })).settledPaise;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      accounts: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceNotePaidChange.deleteMany({
      where: { note: { invoiceId: { in: invoiceIds } } },
    });
    await prisma.invoiceNote.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({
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

  it('carries an unpaid debit note and a credit note excess once, and the first invoice is not touched twice', async () => {
    const client = await staffingClient();
    const paid = await earlier(client, 118_000);
    const credit = await note(paid, {
      kind: 'CREDIT',
      amountPaise: 50_000,
      excessMode: 'HELD',
    });
    expect(credit.status, JSON.stringify(credit.body)).toBe(201);
    const open = await earlier(client);
    const debit = await note(open, { kind: 'DEBIT', amountPaise: 30_000 });
    expect(debit.status, JSON.stringify(debit.body)).toBe(201);
    const settledBefore = await settledOf(open);
    const paidBefore = await settledOf(paid);

    const base = { clientId: client.id, month: MONTH };
    const plain = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      base,
    );
    expect(plain.status, JSON.stringify(plain.body)).toBe(200);
    const offered: PreviewNote[] = plain.body.availableNotes;
    expect(
      offered.map((n) => [n.number, n.amountPaise, n.included]).sort(),
    ).toEqual(
      [
        [credit.body.number, -50_000, false],
        [debit.body.number, 30_000, false],
      ].sort(),
    );

    const withNotes = {
      ...base,
      noteIds: [credit.body.id, debit.body.id],
    };
    const shown = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      withNotes,
    );
    expect(shown.body.subtotalPaise).toBe(plain.body.subtotalPaise - 20_000);

    const raised = await post(
      cookies.accounts,
      '/invoices/staffing',
      withNotes,
    );
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const carriedLines = raised.body.lines.filter(
      (l: { lineKind: string; candidateName: string }) =>
        l.lineKind === 'ADJUSTMENT' && l.candidateName === 'Note carried',
    );
    expect(
      carriedLines.map((l: { feePaise: number }) => l.feePaise).sort(),
    ).toEqual([-50_000, 30_000].sort());
    const lines = await prisma.invoiceLine.findMany({
      where: { invoiceId: raised.body.id, noteId: { not: null } },
      select: { noteId: true },
    });
    expect(lines.map((l) => l.noteId).sort()).toEqual(
      [credit.body.id, debit.body.id].sort(),
    );

    // The notes' own invoices are unchanged by the carry.
    expect(await settledOf(open)).toBe(settledBefore);
    expect(await settledOf(paid)).toBe(paidBefore);

    // Carried once: no longer offered, refused by name, and the debit note cannot be marked paid.
    const listed = await get(
      cookies.accounts,
      `/invoice-notes?q=${encodeURIComponent(client.name)}`,
    );
    expect(
      listed.body.items.map(
        (n: { carriedOn: { number: string } | null }) => n.carriedOn?.number,
      ),
    ).toEqual([raised.body.number, raised.body.number]);
    expect(listed.body.heldCreditPaise).toBe(0);
    expect(listed.body.debitUnpaidCount).toBe(0);
    const twice = await post(cookies.accounts, '/invoices/staffing/preview', {
      ...base,
      noteIds: [debit.body.id],
    });
    expect(twice.status).toBe(400);
    const pay = await post(
      cookies.accounts,
      `/invoice-notes/${debit.body.id}/paid`,
    );
    expect(pay.status, JSON.stringify(pay.body)).toBe(409);
    expect(pay.body.message).toContain(raised.body.number);

    // Voiding the carrying invoice frees both notes to be carried again.
    const voided = await post(
      cookies.boss,
      `/invoices/${raised.body.id}/void`,
      { reason: 'Raised by mistake for the test.' },
    );
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    const freed = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      base,
    );
    expect(freed.body.availableNotes).toHaveLength(2);
  });

  it('refuses a note of another client, a paid debit note and a supplementary carry', async () => {
    const client = await staffingClient();
    const other = await staffingClient();
    const otherInvoice = await earlier(other);
    const foreign = await note(otherInvoice, {
      kind: 'DEBIT',
      amountPaise: 10_000,
    });
    const own = await earlier(client);
    const debit = await note(own, { kind: 'DEBIT', amountPaise: 10_000 });
    const base = { clientId: client.id, month: MONTH };
    const wrongClient = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      { ...base, noteIds: [foreign.body.id] },
    );
    expect(wrongClient.status).toBe(400);

    const paid = await post(
      cookies.accounts,
      `/invoice-notes/${debit.body.id}/paid`,
    );
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const stale = await post(cookies.accounts, '/invoices/staffing/preview', {
      ...base,
      noteIds: [debit.body.id],
    });
    expect(stale.status).toBe(400);
    const offered = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      base,
    );
    expect(offered.body.availableNotes).toEqual([]);

    const supplementary = await post(
      cookies.accounts,
      '/invoices/staffing/preview',
      { ...base, supplementary: true, noteIds: [debit.body.id] },
    );
    expect(supplementary.status).toBe(400);
  });

  it('refuses to carry a debit note that is paid while the raise is in flight, and the note stays uncarried', async () => {
    const client = await staffingClient();
    const own = await earlier(client);
    const debit = await note(own, { kind: 'DEBIT', amountPaise: 10_000 });
    expect(debit.status, JSON.stringify(debit.body)).toBe(201);
    const withNote = {
      clientId: client.id,
      month: MONTH,
      noteIds: [debit.body.id],
    };
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => (locked = resolve));
    // Another writer holds the note row and pays it; the raise passes its carryable read, then waits on the row.
    const payer = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "invoice_notes" WHERE "id" = ${debit.body.id} FOR UPDATE`;
      locked();
      await held;
      await tx.invoiceNote.update({
        where: { id: debit.body.id },
        data: { paidAt: new Date(), paidById: accounts.id },
      });
    });
    await hasLock;
    const raising = post(cookies.accounts, '/invoices/staffing', withNote).then(
      (r) => r,
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
    release();
    await payer;
    const raised = await raising;
    expect(raised.status, JSON.stringify(raised.body)).toBe(409);
    expect(
      await prisma.invoiceLine.count({
        where: { noteId: debit.body.id, archivedAt: null },
      }),
    ).toBe(0);
  });
});
