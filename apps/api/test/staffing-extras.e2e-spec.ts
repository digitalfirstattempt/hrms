import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { InvoicesService } from './../src/invoices/invoices.service.js';
import { StaffingExtrasService } from './../src/invoices/staffing-extras.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2026-09';
const MONTH_DATE = new Date('2026-09-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Overtime, incentive and reimbursement billing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const cookies = {} as Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const raise = (cookie: string, body: object) =>
    post(cookie, '/invoices/staffing', body);
  const preview = (cookie: string, body: object) =>
    post(cookie, '/invoices/staffing/preview', body);
  const extras = (clientId: string, rest = '') =>
    `/clients/${clientId}/staffing-extras${rest}`;

  const makeClient = async (managerId = manager.id) => {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  };

  /** A person deployed at `site`, with a payslip, and optionally a client-approved timesheet for the month. */
  async function person(
    clientId: string,
    site: string,
    options: { approved?: boolean; payslip?: boolean } = {},
  ) {
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: user.id,
        createdById: boss.id,
        site,
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    if (options.payslip !== false) {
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
    }
    if (options.approved !== false) {
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: deployment.id,
          month: MONTH_DATE,
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: day('2026-09-30'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
    return user;
  }

  const approveBody = {
    approverName: 'Deepa client',
    approvedOn: '2026-09-30',
    note: 'Email from the client',
  };

  /** A client with one billed person, plus a record helper. */
  async function setup() {
    const client = await makeClient();
    const user = await person(client.id, 'Pune');
    return { client, user };
  }

  const record = (
    clientId: string,
    over: Record<string, unknown> = {},
    cookie = cookies.accounts,
  ) =>
    post(cookie, extras(clientId), {
      month: MONTH,
      kind: 'OVERTIME',
      description: 'Night shift hours',
      costPaise: 100_000,
      treatment: 'MARKUP',
      markupBasisPoints: 1000,
      ...over,
    });

  const recordApproved = async (
    clientId: string,
    over: Record<string, unknown> = {},
  ) => {
    const made = await record(clientId, over);
    expect(made.status).toBe(201);
    const done = await post(
      cookies.accounts,
      extras(clientId, `/${made.body.id}/approve`),
      approveBody,
    );
    expect(done.status).toBe(200);
    return done.body as { id: string };
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies.boss = await sessionFor(boss);
    cookies.manager = await sessionFor(manager);
    cookies.otherManager = await sessionFor(otherManager);
    cookies.accounts = await sessionFor(accounts);
    cookies.tl = await sessionFor(tl);
    cookies.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.clientBillingMinimumChange.deleteMany({ where: mine });
    await prisma.clientBillingMinimumException.deleteMany({ where: mine });
    await prisma.clientBillingMinimum.deleteMany({ where: mine });
    await prisma.clientExtraDefault.deleteMany({ where: mine });
    await prisma.staffingExtraChange.deleteMany({ where: mine });
    await prisma.staffingExtra.deleteMany({ where: mine });
    await prisma.invoiceNote.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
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

  it("writes are Owner and Accounts, reads add the client's own Manager; others are refused", async () => {
    const { client } = await setup();
    expect((await record(client.id, {}, cookies.boss)).status).toBe(201);
    expect((await record(client.id, {}, cookies.accounts)).status).toBe(201);
    expect((await record(client.id, {}, cookies.manager)).status).toBe(403);
    expect((await record(client.id, {}, cookies.tl)).status).toBe(403);
    expect((await record(client.id, {}, cookies.recruiter)).status).toBe(403);
    for (const who of ['boss', 'manager', 'accounts'] as const) {
      const res = await get(cookies[who], extras(client.id));
      expect(res.status, who).toBe(200);
      expect(res.body.total).toBe(2);
    }
    expect((await get(cookies.otherManager, extras(client.id))).status).toBe(
      404,
    );
    expect((await get(cookies.tl, extras(client.id))).status).toBe(403);
    expect(
      (await get(cookies.manager, extras(client.id, '/changes'))).body.total,
    ).toBe(2);
    expect(
      (await get(cookies.otherManager, extras(client.id, '/changes'))).status,
    ).toBe(404);
  });

  it('checks the treatment, the month and the person', async () => {
    const { client, user } = await setup();
    const bad = async (over: Record<string, unknown>, text: RegExp) => {
      const res = await record(client.id, over);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(text);
    };
    await bad({ treatment: 'MARKUP', markupBasisPoints: null }, /markup/i);
    await bad({ treatment: 'MARKUP', markupBasisPoints: 10_001 }, /markup/i);
    await bad(
      { treatment: 'PASS_THROUGH', markupBasisPoints: 500 },
      /no markup/i,
    );
    await bad({ costPaise: 0 }, /above zero/i);
    await bad({ costPaise: 1.5 }, /whole paise/i);
    await bad({ month: '2999-01' }, /not started/i);
    await bad({ description: '   ' }, /describe/i);
    await bad({ employeeId: boss.id }, /not deployed/i);
    const ok = await record(client.id, {
      employeeId: user.id,
      kind: 'REIMBURSEMENT',
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      status: 'PENDING',
      markupPaise: 0,
      billedPaise: 100_000,
      employee: { id: user.id },
    });
  });

  it('bills only client-approved amounts, at cost or with markup, and stores the treatment on the invoice', async () => {
    const { client } = await setup();
    const overtime = await recordApproved(client.id);
    const reimbursement = await recordApproved(client.id, {
      kind: 'REIMBURSEMENT',
      description: 'Travel to site',
      costPaise: 55_555,
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
    });
    // Never approved: not on the preview.
    const pending = await record(client.id, { description: 'Pending only' });
    expect(pending.status).toBe(201);

    const pre = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(pre.status).toBe(200);
    expect(
      pre.body.availableExtras.map((e: { id: string }) => e.id).sort(),
    ).toEqual([overtime.id, reimbursement.id].sort());
    // fee 200,000 + overtime 100,000 + 10,000 markup + reimbursement 55,555
    expect(pre.body.subtotalPaise).toBe(365_555);
    expect(pre.body.basis).toMatchObject({
      extrasCostPaise: 155_555,
      extrasMarkupPaise: 10_000,
    });

    const noIds = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(noIds.status).toBe(400);
    expect(JSON.stringify(noIds.body)).toMatch(/extraIds/);
    const res = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
      extraIds: [overtime.id, reimbursement.id],
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalPaise).toBe(365_555);
    expect(res.body.staffingBasis).toMatchObject({
      extrasCostPaise: 155_555,
      extrasMarkupPaise: 10_000,
    });
    const lines = res.body.lines.filter(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(
      lines
        .map(
          (l: {
            feePaise: number;
            costPaise: number;
            markupBasisPoints: number;
          }) => [l.feePaise, l.costPaise, l.markupBasisPoints],
        )
        .sort(),
    ).toEqual([
      [110_000, 100_000, 1000],
      [55_555, 55_555, 0],
    ]);

    // Billed: tied to the invoice, not offered again, not cancellable.
    const list = await get(
      cookies.boss,
      extras(client.id, '?status=CLIENT_APPROVED'),
    );
    expect(list.body.items).toHaveLength(2);
    expect(
      list.body.items.every(
        (e: { invoice: { number: string } | null }) =>
          e.invoice?.number === res.body.number,
      ),
    ).toBe(true);
    const cancelBilled = await post(
      cookies.boss,
      extras(client.id, `/${overtime.id}/cancel`),
      { reason: 'Mistake' },
    );
    expect(cancelBilled.status).toBe(409);
    expect(JSON.stringify(cancelBilled.body)).toContain(res.body.number);
    const log = await prisma.staffingExtraChange.count({
      where: { clientId: client.id, action: 'BILLED' },
    });
    expect(log).toBe(2);
  });

  it('a pure-agent reimbursement is listed without GST, the invoice adds up, and notes keep it untaxed (D-1135)', async () => {
    const { client } = await setup();
    // Only a reimbursement billed at cost can be a pure agent's.
    const overtime = await record(client.id, { pureAgent: true });
    expect(overtime.status).toBe(400);
    const markedUp = await record(client.id, {
      kind: 'REIMBURSEMENT',
      pureAgent: true,
    });
    expect(markedUp.status).toBe(400);
    const pure = await recordApproved(client.id, {
      kind: 'REIMBURSEMENT',
      description: 'Uniforms bought for the client',
      costPaise: 100_000,
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
      pureAgent: true,
    });
    const pre = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(pre.status).toBe(200);
    expect(pre.body.exemptPaise).toBe(100_000);
    expect(pre.body.availableExtras[0].pureAgent).toBe(true);
    const res = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
      extraIds: [pure.id],
    });
    expect(res.status).toBe(201);
    const body = res.body;
    expect(body.exemptPaise).toBe(100_000);
    const line = body.lines.find(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(line).toMatchObject({ feePaise: 100_000, pureAgent: true });
    // GST is on the rest of the subtotal; the total adds up.
    const tax = body.cgstPaise + body.sgstPaise + body.igstPaise;
    const taxable = body.subtotalPaise - body.exemptPaise;
    expect(Math.abs(tax - (taxable * body.gstRatePercent) / 100)).toBeLessThan(
      2,
    );
    expect(body.totalPaise).toBe(body.subtotalPaise + tax);
    expect(pre.body.totalPaise).toBe(body.totalPaise);
    const pdf = await get(cookies.accounts, `/invoices/${body.id}/pdf`);
    expect(pdf.status).toBe(200);

    // A partial credit note taxes only its non-exempt part and can not pass what was billed without GST.
    const note = (amountPaise: number, exemptPaise?: number) =>
      post(cookies.accounts, '/invoice-notes', {
        invoiceId: body.id,
        kind: 'CREDIT',
        reason: 'CORRECTION',
        amountPaise,
        exemptPaise,
        description: 'Part of the uniforms returned',
      });
    const tooMuch = await note(150_000, 120_000);
    expect(tooMuch.status).toBe(400);
    const beyondAmount = await note(50_000, 60_000);
    expect(beyondAmount.status).toBe(400);
    const ok = await note(100_000, 100_000);
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      exemptPaise: 100_000,
      subtotalPaise: 100_000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 100_000,
    });
    const again = await note(10_000, 10_000);
    expect(again.status).toBe(400);
    const plain = await note(10_000);
    expect(plain.status).toBe(201);
    expect(plain.body.exemptPaise).toBe(0);
    expect(plain.body.totalPaise).toBeGreaterThan(10_000);
  });

  it('a raised invoice keeps its treatment when nothing else may change it', async () => {
    const { client } = await setup();
    const e = await recordApproved(client.id);
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [e.id],
    });
    expect(res.status).toBe(201);
    // No endpoint edits the treatment; the stored line is what the invoice shows later.
    const row = await prisma.staffingExtra.findUniqueOrThrow({
      where: { id: e.id },
    });
    await prisma.$executeRaw`UPDATE "staffing_extras" SET "markupBasisPoints" = 5000 WHERE "id" = ${e.id}`;
    const again = await get(cookies.boss, `/invoices/${res.body.id}`);
    const line = again.body.lines.find(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(row.markupBasisPoints).toBe(1000);
    expect(line).toMatchObject({ feePaise: 110_000, markupBasisPoints: 1000 });
  });

  it('bills the chosen amounts only: none with an empty list, 400 for one that is not available', async () => {
    const { client } = await setup();
    const a = await recordApproved(client.id);
    const pending = await record(client.id);
    const none = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(none.body.subtotalPaise).toBe(200_000);
    expect(none.body.availableExtras[0]).toMatchObject({
      id: a.id,
      included: false,
    });
    const notApproved = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [pending.body.id],
    });
    expect(notApproved.status).toBe(400);
    const stranger = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [randomUUID()],
    });
    expect(stranger.status).toBe(400);
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalPaise).toBe(200_000);
    const after = await get(
      cookies.boss,
      extras(client.id, '?status=CLIENT_APPROVED'),
    );
    expect(after.body.items[0].invoice).toBeNull();
  });

  it('only a pending amount is approved, only an unbilled one is cancelled, each with a reason or evidence', async () => {
    const { client } = await setup();
    const made = await record(client.id);
    const id = made.body.id as string;
    const approve = (body: object) =>
      post(cookies.accounts, extras(client.id, `/${id}/approve`), body);
    expect((await approve({ ...approveBody, note: ' ' })).status).toBe(400);
    expect(
      (await approve({ ...approveBody, approvedOn: '2999-01-01' })).status,
    ).toBe(400);
    expect((await approve(approveBody)).status).toBe(200);
    expect((await approve(approveBody)).status).toBe(409);
    expect(
      (
        await post(cookies.boss, extras(client.id, `/${id}/cancel`), {
          reason: '',
        })
      ).status,
    ).toBe(400);
    const cancelled = await post(
      cookies.boss,
      extras(client.id, `/${id}/cancel`),
      {
        reason: 'Client withdrew it',
      },
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(
      (
        await post(cookies.boss, extras(client.id, `/${id}/cancel`), {
          reason: 'Again',
        })
      ).status,
    ).toBe(409);
    expect((await approve(approveBody)).status).toBe(409);
    // Another client's route does not reach it.
    const other = await makeClient();
    expect(
      (
        await post(cookies.boss, extras(other.id, `/${id}/cancel`), {
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    // A cancelled amount is not billed.
    const pre = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
    });
    expect(pre.body.availableExtras).toEqual([]);
  });

  it('voiding the invoice frees the amounts so they bill again, and the log shows it', async () => {
    const { client } = await setup();
    const e = await recordApproved(client.id);
    const body = { clientId: client.id, month: MONTH, extraIds: [e.id] };
    const first = await raise(cookies.boss, body);
    expect(first.status).toBe(201);
    const voided = await post(cookies.boss, `/invoices/${first.body.id}/void`, {
      reason: 'Wrong month',
    });
    expect(voided.status).toBe(200);
    const list = await get(cookies.boss, extras(client.id));
    expect(list.body.items[0].invoice).toBeNull();
    const second = await raise(cookies.boss, body);
    expect(second.status).toBe(201);
    expect(second.body.subtotalPaise).toBe(310_000);
    // Void again: released again, billable again.
    expect(
      (
        await post(cookies.boss, `/invoices/${second.body.id}/void`, {
          reason: 'Again',
        })
      ).status,
    ).toBe(200);
    expect(
      (await get(cookies.boss, extras(client.id))).body.items[0].invoice,
    ).toBeNull();
    const third = await raise(cookies.boss, body);
    expect(third.status).toBe(201);
    expect(third.body.subtotalPaise).toBe(310_000);
    const actions = (
      await prisma.staffingExtraChange.findMany({
        where: { clientId: client.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      })
    ).map((c) => c.action);
    expect(actions).toEqual([
      'RECORDED',
      'CLIENT_APPROVED',
      'BILLED',
      'RELEASED',
      'BILLED',
      'RELEASED',
      'BILLED',
    ]);
  });

  it("refuses an approval dated before the amount's month; one for a month already invoiced is taken and stays unbilled", async () => {
    const { client } = await setup();
    const made = await record(client.id);
    const approve = (id: string, body: object) =>
      post(cookies.accounts, extras(client.id, `/${id}/approve`), body);
    const early = await approve(made.body.id, {
      ...approveBody,
      approvedOn: '2026-08-31',
    });
    expect(early.status).toBe(400);
    expect(JSON.stringify(early.body)).toMatch(/before 2026-09/);
    const invoice = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(invoice.status).toBe(201);
    const late = await approve(made.body.id, approveBody);
    expect(late.status, JSON.stringify(late.body)).toBe(200);
    expect(late.body.invoice).toBeNull();
  });

  it('a late-approved amount is billed on a second numbered invoice for the month; no fee, no minimum, nothing billed twice', async () => {
    const { client } = await setup();
    const made = await record(client.id);
    const first = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    // No month invoice yet is a 400 for a supplementary one (other client).
    const other = await setup();
    const none = await raise(cookies.boss, {
      clientId: other.client.id,
      month: MONTH,
      supplementary: true,
      extraIds: [],
    });
    expect(none.status).toBe(400);
    // Nothing approved yet: 400 with a sentence.
    const empty = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
      extraIds: [],
    });
    expect(empty.status).toBe(400);
    const ok = await post(
      cookies.accounts,
      extras(client.id, `/${made.body.id}/approve`),
      approveBody,
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // A regular raise for the month is still refused; the supplementary flag is the way.
    const regular = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [made.body.id],
    });
    expect(regular.status).toBe(409);
    const bad = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
      adjustments: [{ description: 'x', amountPaise: 100 }],
      extraIds: [made.body.id],
    });
    expect(bad.status).toBe(400);
    const pre = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
    });
    expect(pre.status, JSON.stringify(pre.body)).toBe(200);
    expect(pre.body.availableExtras).toHaveLength(1);
    const supp = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
      extraIds: [made.body.id],
    });
    expect(supp.status, JSON.stringify(supp.body)).toBe(201);
    expect(supp.body.number).not.toBe(first.body.number);
    expect(supp.body.supplementary).toBe(true);
    expect(supp.body.billingMonth).toBe(`${MONTH}-01`);
    expect(
      supp.body.lines.map((l: { lineKind: string }) => l.lineKind),
    ).toEqual(['STAFFING_EXTRA']);
    expect(supp.body.subtotalPaise).toBe(pre.body.subtotalPaise);
    // Billed once: a second supplementary invoice has nothing left.
    const again = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
      extraIds: [made.body.id],
    });
    expect(again.status).toBe(400);
    // The month's own invoice is still the one live regular invoice, and a second supplementary one can follow.
    const more = await record(client.id);
    await post(
      cookies.accounts,
      extras(client.id, `/${more.body.id}/approve`),
      approveBody,
    );
    const second = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      supplementary: true,
      extraIds: [more.body.id],
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.number).not.toBe(supp.body.number);
    // Voiding the supplementary invoice releases its amount, and leaves the regular one alone.
    const voided = await post(cookies.boss, `/invoices/${supp.body.id}/void`, {
      reason: 'Redo',
    });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    const list = await get(
      cookies.boss,
      extras(client.id, '?status=CLIENT_APPROVED'),
    );
    const released = list.body.items.find(
      (i: { id: string }) => i.id === made.body.id,
    );
    expect(released.invoice).toBeNull();
  });

  it('a raise bills exactly the amounts named, never one approved after the preview', async () => {
    const { client } = await setup();
    const first = await recordApproved(client.id);
    const pre = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
    });
    expect(pre.body.availableExtras).toHaveLength(1);
    const later = await recordApproved(client.id, {
      description: 'Approved after the preview',
    });
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [first.id],
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalPaise).toBe(310_000);
    const left = await get(
      cookies.boss,
      extras(client.id, '?status=CLIENT_APPROVED'),
    );
    const open = left.body.items.filter(
      (e: { invoice: unknown }) => e.invoice === null,
    );
    expect(open.map((e: { id: string }) => e.id)).toEqual([later.id]);
  });

  it('chosen amounts of another client or another month are refused', async () => {
    const { client } = await setup();
    const { client: other } = await setup();
    const theirs = await recordApproved(other.id);
    const augustMade = await record(client.id, { month: '2026-08' });
    const august = await post(
      cookies.accounts,
      extras(client.id, `/${augustMade.body.id}/approve`),
      {
        ...approveBody,
        approvedOn: '2026-08-31',
      },
    );
    expect(august.status).toBe(200);
    for (const id of [theirs.id, august.body.id]) {
      const res = await raise(cookies.boss, {
        clientId: client.id,
        month: MONTH,
        extraIds: [id],
      });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(
        /not approved by the client for this month/,
      );
    }
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
  });

  it('an amount cancelled or billed after the preview is refused: 409, nothing written, the raise rolled back', async () => {
    const { client } = await setup();
    const e = await recordApproved(client.id);
    // Cancel it, then make the raise's lookup return it as the preview had (stale), as a race would.
    const stale = await prisma.staffingExtra.findUniqueOrThrow({
      where: { id: e.id },
      select: {
        id: true,
        kind: true,
        description: true,
        costPaise: true,
        treatment: true,
        markupBasisPoints: true,
        pureAgent: true,
        employeeId: true,
        employee: { select: { name: true } },
      },
    });
    expect(
      (
        await post(cookies.boss, extras(client.id, `/${e.id}/cancel`), {
          reason: 'Withdrawn',
        })
      ).status,
    ).toBe(200);
    const service = app.get(StaffingExtrasService);
    const spy = vi.spyOn(service, 'billable').mockResolvedValue([stale]);
    let res;
    try {
      res = await raise(cookies.boss, {
        clientId: client.id,
        month: MONTH,
        extraIds: [e.id],
      });
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toMatch(/cancelled or billed/);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
    // The number comes from the same transaction, so the rollback gives it back (D-097); the series is shared with parallel specs, so it is not compared.
    expect(
      (await prisma.staffingExtra.findUniqueOrThrow({ where: { id: e.id } }))
        .invoiceId,
    ).toBeNull();

    // Billed already: a second raise for the month names the invoice (409) and takes no number either.
    const e2 = await recordApproved(client.id, { description: 'Second' });
    const first = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [e2.id],
    });
    expect(first.status).toBe(201);
    const again = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [e2.id],
    });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain(first.body.number);
  });

  it('an adjustment that takes the invoice below its pure-agent reimbursement is refused: 400', async () => {
    const { client } = await setup();
    const pure = await recordApproved(client.id, {
      kind: 'REIMBURSEMENT',
      description: 'Uniforms bought for the client',
      costPaise: 100_000,
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
      pureAgent: true,
    });
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [pure.id],
      adjustments: [{ description: 'Large credit', amountPaise: -250_000 }],
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/pure-agent reimbursement/);
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
  });

  it('extras sit beside a monthly minimum top-up and never change it', async () => {
    const { client } = await setup();
    const put = await http()
      .put(`/api/v1/clients/${client.id}/billing-minimum`)
      .set('Cookie', cookies.boss)
      .set('X-Requested-With', 'e2e')
      .send({ minMonthlyPaise: 300_000 });
    expect(put.status).toBe(200);
    const e = await recordApproved(client.id);
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [e.id],
    });
    expect(res.status).toBe(201);
    // fee 200,000 topped up by 100,000 to the minimum, plus the overtime 110,000: the extra is not in the comparison.
    expect(res.body.subtotalPaise).toBe(410_000);
    expect(res.body.staffingBasis.minimum).toMatchObject({
      topUpPaise: 100_000,
    });
    expect(res.body.staffingBasis).toMatchObject({
      extrasCostPaise: 100_000,
      extrasMarkupPaise: 10_000,
    });
  });

  it('rounds a half-paisa markup up and keeps cost and basis points on the line', async () => {
    const { client } = await setup();
    const e = await recordApproved(client.id, {
      costPaise: 1,
      markupBasisPoints: 5000,
    });
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [e.id],
    });
    expect(res.status).toBe(201);
    const line = res.body.lines.find(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(line).toMatchObject({
      feePaise: 2,
      costPaise: 1,
      markupBasisPoints: 5000,
    });
  });

  it("a client's default treatment per kind: set, read, scoped, validated, cleared, and it never changes an amount", async () => {
    const client = await makeClient();
    const path = `/clients/${client.id}/staffing-extra-defaults`;
    const put = (cookie: string, body: object, p = path) =>
      http()
        .put(`/api/v1${p}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'e2e')
        .send(body);
    const del = (cookie: string, kind: string) =>
      http()
        .delete(`/api/v1${path}/${kind}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'e2e');

    expect((await get(cookies.accounts, path)).body).toEqual({ items: [] });
    const set = await put(cookies.accounts, {
      kind: 'OVERTIME',
      treatment: 'MARKUP',
      markupBasisPoints: 1250,
    });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({
      kind: 'OVERTIME',
      treatment: 'MARKUP',
      markupBasisPoints: 1250,
    });
    // A second kind, and a replace of the first.
    await put(cookies.boss, {
      kind: 'INCENTIVE',
      treatment: 'MARKUP',
      markupBasisPoints: 500,
    });
    await put(cookies.boss, { kind: 'OVERTIME', treatment: 'PASS_THROUGH' });
    const list = await get(cookies.manager, path);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([
      { kind: 'OVERTIME', treatment: 'PASS_THROUGH', markupBasisPoints: null },
      { kind: 'INCENTIVE', treatment: 'MARKUP', markupBasisPoints: 500 },
    ]);

    // Validation, roles and scope.
    const bad = async (body: object) =>
      expect((await put(cookies.accounts, body)).status).toBe(400);
    await bad({ kind: 'OVERTIME', treatment: 'MARKUP' });
    await bad({ kind: 'OVERTIME', treatment: 'MARKUP', markupBasisPoints: 0 });
    await bad({
      kind: 'OVERTIME',
      treatment: 'MARKUP',
      markupBasisPoints: 10_001,
    });
    await bad({
      kind: 'OVERTIME',
      treatment: 'PASS_THROUGH',
      markupBasisPoints: 100,
    });
    await bad({ kind: 'BONUS', treatment: 'MARKUP', markupBasisPoints: 100 });
    const body = { kind: 'OVERTIME', treatment: 'PASS_THROUGH' };
    expect((await put(cookies.manager, body)).status).toBe(403);
    expect((await put(cookies.tl, body)).status).toBe(403);
    expect((await get(cookies.tl, path)).status).toBe(403);
    expect((await get(cookies.otherManager, path)).status).toBe(404);
    expect((await put(cookies.otherManager, body)).status).toBe(403);
    expect((await del(cookies.manager, 'OVERTIME')).status).toBe(403);
    expect((await del(cookies.accounts, 'BONUS')).status).toBe(400);

    // An amount keeps the treatment it is recorded with, whatever the default says.
    const made = await record(client.id, {
      treatment: 'MARKUP',
      markupBasisPoints: 2000,
    });
    expect(made.status).toBe(201);
    await put(cookies.boss, {
      kind: 'OVERTIME',
      treatment: 'MARKUP',
      markupBasisPoints: 300,
    });
    const after = await get(cookies.boss, extras(client.id));
    expect(after.body.items[0]).toMatchObject({
      treatment: 'MARKUP',
      markupBasisPoints: 2000,
    });

    expect((await del(cookies.accounts, 'OVERTIME')).status).toBe(204);
    expect((await del(cookies.accounts, 'OVERTIME')).status).toBe(204);
    expect((await get(cookies.accounts, path)).body.items).toHaveLength(1);
  });

  it('the Audit Center reads the extras log', async () => {
    const { client } = await setup();
    await recordApproved(client.id);
    const res = await get(
      cookies.boss,
      `/audit-events?actorId=${accounts.id}&area=FINANCE`,
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain(
      'Staffing extra: client approved',
    );
  });
});
