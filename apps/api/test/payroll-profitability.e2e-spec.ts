import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { readXlsx } from './../src/candidate-import/xlsx-reader.js';
import { parseCsv } from './../src/leads/lead-csv.js';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';
import { invoiceNumbering, noteNumbering } from './invoice-fixture.js';

const MONTH = '2032-05';
const MONTH_DATE = new Date('2032-05-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Client-wise payroll profitability (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** Sign in first; a supertest request is a thenable, so it is wrapped. */
  type Pending = { expect: (status: number) => request.Test };
  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    const test = http().get(`/api/v1${path}`).set('Cookie', cookie);
    return { expect: (status) => test.expect(status) };
  }

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  const client = (manager: TestUser) =>
    prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Cost ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, name: true },
    });

  const deploy = (
    clientId: string,
    userId: string,
    createdById: string,
    site: string,
    startsOn: string,
    endsOn: string | null = null,
    status: 'ACTIVE' | 'ENDED' = 'ACTIVE',
  ) =>
    prisma.employeeDeployment.create({
      data: {
        clientId,
        userId,
        createdById,
        site,
        startsOn: day(startsOn),
        endsOn: endsOn ? day(endsOn) : null,
        status,
      },
      select: { id: true },
    });

  const payslip = (
    userId: string,
    generatedById: string,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.payslip.create({
      data: {
        userId,
        generatedById,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        ...extra,
      },
      select: { id: true },
    });

  let siteSeq = 0;

  /** An invoice of 1_180_000 with a subtotal of 1_000_000 (18% GST) unless `total` is given. */
  const invoice = (
    clientId: string,
    createdById: string,
    options: {
      date?: string;
      billingMonth?: string;
      total?: number;
      settled?: number;
      status?: 'ISSUED' | 'VOID';
      kind?: 'PLACEMENT' | 'STAFFING';
    } = {},
  ) => {
    const date = options.date ?? '2032-05-10';
    const kind = options.kind ?? 'STAFFING';
    siteSeq += 1;
    const total = options.total ?? 1_180_000;
    const gst = Math.round((total * 18) / 118);
    return prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId,
        clientName: 'Deepa client',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: true,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate('2032-06-30'),
        subtotalPaise: total - gst,
        gstRatePercent: 18,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: gst,
        totalPaise: total,
        settledPaise: options.settled ?? 0,
        status: options.status ?? 'ISSUED',
        kind,
        // A staffing invoice bills a month (T-1163); the site key keeps several in one month apart.
        ...(kind === 'STAFFING'
          ? {
              billingMonth: toDbDate(
                options.billingMonth ?? `${date.slice(0, 7)}-01`,
              ),
              siteKey: `s${siteSeq}`,
              site: `S${siteSeq}`,
            }
          : {}),
        createdById,
      },
      select: { id: true },
    });
  };

  const writeOff = (
    invoiceId: string,
    amountPaise: number,
    status: 'APPROVED' | 'PENDING' | 'REJECTED',
    by: string,
  ) =>
    prisma.invoiceWriteOff.create({
      data: {
        invoiceId,
        amountPaise,
        reason: 'Deepa',
        requestedById: by,
        status,
        ...(status !== 'PENDING'
          ? {
              decidedById: by,
              decidedAt: new Date(),
              ...(status === 'REJECTED' ? { decisionNote: 'Deepa' } : {}),
            }
          : {}),
      },
    });

  /** Two clients: Pune (2 people, 1 approved timesheet) and Nashik (1 person) for the first, Goa for the second. */
  async function build() {
    const people = await org();
    const { boss, manager, otherManager } = people;
    const first = await client(manager);
    const second = await client(otherManager);
    const [e1, e2, e3, e4, e5] = await Promise.all(
      [0, 1, 2, 3, 4].map(() => createDeepa('RECRUITER', people.tl.id)),
    );
    const d1 = await deploy(first.id, e1.id, boss.id, 'Pune', '2032-01-01');
    await deploy(first.id, e2.id, boss.id, 'Pune', '2032-01-01');
    await deploy(first.id, e3.id, boss.id, 'Nashik', '2032-01-01');
    await deploy(second.id, e4.id, boss.id, 'Goa', '2032-01-01');
    // e5 spent 10 days at the first client and 21 at the second: the whole payslip lands on the second.
    await deploy(
      first.id,
      e5.id,
      boss.id,
      'Pune',
      '2032-01-01',
      '2032-05-10',
      'ENDED',
    );
    await deploy(second.id, e5.id, boss.id, 'Goa', '2032-05-11');

    const component = await prisma.earningComponent.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa conveyance ${randomUUID().slice(0, 8)}`,
        kind: 'FLAT_PAISE',
        value: 50_000,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const p1 = await payslip(e1.id, boss.id, {
      grossPaise: 3_000_000,
      earningsPaise: 150_000,
      unpaidLeaveHalfDays: 2,
      unpaidLeavePaise: 40_000,
      employerContributionsPaise: 360_000,
    });
    await prisma.payslipEarning.createMany({
      data: [
        {
          payslipId: p1.id,
          componentId: component.id,
          name: 'Deepa conveyance',
          kind: 'FLAT_PAISE',
          value: 50_000,
          amountPaise: 50_000,
          sortOrder: 0,
        },
        {
          payslipId: p1.id,
          componentId: null,
          name: 'Approved incentives',
          kind: 'FLAT_PAISE',
          value: 100_000,
          amountPaise: 100_000,
          sortOrder: 1,
        },
      ],
    });
    await payslip(e2.id, boss.id, {
      grossPaise: 2_000_000,
      employerContributionsPaise: 240_000,
    });
    // A voided payslip never counts.
    await payslip(e2.id, boss.id, {
      grossPaise: 999_999,
      archivedAt: new Date(),
    });
    await payslip(e4.id, boss.id, {
      grossPaise: 1_000_000,
      employerContributionsPaise: 100_000,
    });
    await payslip(e5.id, boss.id, { grossPaise: 800_000 });

    await prisma.deploymentTimesheet.create({
      data: {
        deploymentId: d1.id,
        month: MONTH_DATE,
        status: 'CLIENT_APPROVED',
        verifiedAt: new Date(),
        verifiedById: boss.id,
        approverName: 'Deepa client',
        approvedOn: day('2032-05-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });
    // First client: one issued invoice with an approved write-off, a pending one, a part payment, plus
    // a void invoice and one dated outside the month that count for nothing.
    const billed = await invoice(first.id, boss.id, { settled: 400_000 });
    await writeOff(billed.id, 118_000, 'APPROVED', boss.id);
    await invoice(first.id, boss.id, { date: '2032-05-20', total: 590_000 });
    await invoice(first.id, boss.id, { status: 'VOID' });
    await invoice(first.id, boss.id, { date: '2032-04-30' });
    return { ...people, first, second, billed };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.invoiceNote.deleteMany({
      where: { invoice: { client: owned } },
    });
    await prisma.invoiceWriteOff.deleteMany({
      where: { invoice: { client: owned } },
    });
    await prisma.invoiceLine.deleteMany({
      where: { invoice: { client: owned } },
    });
    await prisma.invoice.deleteMany({ where: { client: owned } });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.payslipEarning.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.earningComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('splits a client by site and the sites add up to the client (T-1035)', async () => {
    const people = await org();
    const { boss, manager } = people;
    const c = await client(manager);
    const [e1, e2] = await Promise.all(
      [0, 1].map(() => createDeepa('RECRUITER', people.tl.id)),
    );
    await deploy(c.id, e1.id, boss.id, 'Pune', '2032-01-01');
    await deploy(c.id, e2.id, boss.id, ' Nashik ', '2032-01-01');
    await payslip(e1.id, boss.id, { grossPaise: 300_000 });
    await payslip(e2.id, boss.id, { grossPaise: 200_000 });
    // One invoice for every site: Pune and Nashik lines plus an unsited adjustment.
    const all = await invoice(c.id, boss.id, { settled: 400_000 });
    await prisma.invoice.update({
      where: { id: all.id },
      data: { siteKey: '', site: null },
    });
    const line = (
      site: string | null,
      feePaise: number,
      lineKind: 'STAFFING_FEE' | 'ADJUSTMENT',
    ) => ({
      invoiceId: all.id,
      candidateName: site ?? 'Adjustment',
      requirementTitle: 'Deepa',
      feePaise,
      lineKind,
      site,
    });
    await prisma.invoiceLine.createMany({
      data: [
        line('Pune', 600_000, 'STAFFING_FEE'),
        line('Nashik', 300_000, 'STAFFING_FEE'),
        line(null, 100_000, 'ADJUSTMENT'),
      ],
    });
    // One invoice raised for Nashik alone.
    const nashik = await invoice(c.id, boss.id, { total: 590_000 });
    await prisma.invoice.update({
      where: { id: nashik.id },
      data: { siteKey: 'nashik', site: 'Nashik' },
    });

    const q = `month=${MONTH}&clientId=${c.id}`;
    const perClient = await (
      await get(manager, `/payroll-profitability?${q}`)
    ).expect(200);
    const bySite = await (
      await get(manager, `/payroll-profitability?${q}&bySite=true`)
    ).expect(200);
    const rows = bySite.body.items as {
      site: string;
      invoicedPaise: number;
      outstandingPaise: number;
      payrollCostPaise: number;
      revenuePaise: number;
      headcount: number;
    }[];
    const by = Object.fromEntries(rows.map((r) => [r.site, r]));
    expect(by['Pune'].invoicedPaise).toBe(600_000);
    expect(by['Nashik'].invoicedPaise).toBe(800_000);
    expect(by[''].invoicedPaise).toBe(100_000);
    expect(by['Pune'].payrollCostPaise).toBe(300_000);
    expect(by['Nashik'].headcount).toBe(1);
    for (const key of [
      'invoicedPaise',
      'revenuePaise',
      'outstandingPaise',
      'payrollCostPaise',
      'headcount',
    ] as const) {
      expect(rows.reduce((sum, r) => sum + r[key], 0)).toBe(
        perClient.body.items[0][key],
      );
      expect(bySite.body.totals[key]).toBe(perClient.body.totals[key]);
    }
    expect(perClient.body.items[0].site).toBeNull();
  });

  it('puts revenue, cost, margin and outstanding side by side for a client', async () => {
    const { manager, first } = await build();
    const res = await (
      await get(manager, `/payroll-profitability?month=${MONTH}`)
    ).expect(200);
    expect(res.body).toMatchObject({ month: MONTH, total: 1, page: 1 });
    // Subtotals 1_000_000 + 500_000; the write-off 118_000 carries 100_000 of it; the rest is cost.
    expect(res.body.items[0]).toMatchObject({
      clientId: first.id,
      clientName: first.name,
      sites: 'Nashik, Pune',
      siteCount: 2,
      headcount: 3,
      payslipCount: 2,
      invoicedPaise: 1_500_000,
      writtenOffPaise: 100_000,
      revenuePaise: 1_400_000,
      payrollCostPaise: 5_110_000,
      employerCostPaise: 600_000,
      feeMarginPaise: 1_400_000 - 5_710_000,
      marginBasisPoints: -30786,
      // 1_180_000 - 400_000 and 590_000.
      outstandingPaise: 1_370_000,
    });
    expect(res.body.totals).toMatchObject({
      headcount: 3,
      revenuePaise: 1_400_000,
      feeMarginPaise: -4_310_000,
      outstandingPaise: 1_370_000,
    });
  });

  it('counts a billed extra as revenue and its markup as margin (T-1202)', async () => {
    const { boss, manager } = await build();
    const only = await client(manager);
    const path = `/payroll-profitability?month=${MONTH}&clientId=${only.id}`;
    // Subtotal 1_000_000 holds an overtime line of 110_000 that cost 100_000 (10% markup).
    const inv = await invoice(only.id, boss.id);
    await prisma.invoiceLine.create({
      data: {
        invoiceId: inv.id,
        candidateName: 'Deepa',
        requirementTitle: 'Overtime',
        feePaise: 110_000,
        lineKind: 'STAFFING_EXTRA',
        costPaise: 100_000,
        markupBasisPoints: 1000,
      },
    });
    const res = await (await get(boss, path)).expect(200);
    expect(res.body.items[0]).toMatchObject({
      revenuePaise: 1_000_000,
      extrasCostPaise: 100_000,
      extrasMarkupPaise: 10_000,
      feeMarginPaise: 900_000,
    });
    expect(res.body.totals).toMatchObject({
      extrasCostPaise: 100_000,
      extrasMarkupPaise: 10_000,
    });
  });

  it('ignores a placement invoice: it changes neither revenue nor outstanding (T-1163)', async () => {
    const { boss, manager } = await build();
    const only = await client(manager);
    await invoice(only.id, boss.id, { kind: 'PLACEMENT', total: 236_000 });
    const path = `/payroll-profitability?month=${MONTH}&clientId=${only.id}`;
    const before = await (await get(boss, path)).expect(200);
    expect(before.body.items).toHaveLength(0);
    await invoice(only.id, boss.id, { total: 236_000 });
    const after = await (await get(boss, path)).expect(200);
    expect(after.body.items[0]).toMatchObject({
      invoicedPaise: 200_000,
      outstandingPaise: 236_000,
    });
  });

  it('counts a staffing invoice in its billing month, not its invoice date month (T-1163)', async () => {
    const { boss, manager } = await build();
    const only = await client(manager);
    await invoice(only.id, boss.id, {
      date: '2032-06-03',
      billingMonth: '2032-05-01',
      total: 236_000,
    });
    await invoice(only.id, boss.id, {
      date: '2032-05-28',
      billingMonth: '2032-04-01',
      total: 118_000,
    });
    const may = await (
      await get(
        boss,
        `/payroll-profitability?month=${MONTH}&clientId=${only.id}`,
      )
    ).expect(200);
    expect(may.body.items).toHaveLength(1);
    expect(may.body.items[0]).toMatchObject({
      invoicedPaise: 200_000,
      outstandingPaise: 236_000,
    });
    const june = await (
      await get(
        boss,
        `/payroll-profitability?month=2032-06&clientId=${only.id}`,
      )
    ).expect(200);
    expect(june.body.items).toHaveLength(0);
  });

  it('moves revenue by credit and debit notes and shows the expected fee (T-1036)', async () => {
    const { boss, manager } = await build();
    const only = await client(manager);
    const inv = await invoice(only.id, boss.id, { total: 1_180_000 });
    await prisma.invoice.update({
      where: { id: inv.id },
      data: {
        staffingBasis: {
          serviceFeePaise: 900_000,
          minimum: { commitmentPaise: 0, topUpPaise: 50_000 },
        },
      },
    });
    const note = (kind: 'CREDIT' | 'DEBIT', invoiceId: string, paise: number) =>
      prisma.invoiceNote.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          ...noteNumbering(kind, '2032-05-12'),
          invoiceId,
          kind,
          reason: 'CORRECTION',
          noteDate: toDbDate('2032-05-12'),
          description: 'Deepa',
          subtotalPaise: paise,
          gstRatePercent: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
          totalPaise: paise,
          createdById: boss.id,
        },
      });
    const placement = await invoice(only.id, boss.id, {
      kind: 'PLACEMENT',
      total: 118_000,
    });
    await note('CREDIT', inv.id, 200_000);
    await note('DEBIT', inv.id, 50_000);
    await note('CREDIT', placement.id, 90_000);
    const res = await (
      await get(
        boss,
        `/payroll-profitability?month=${MONTH}&clientId=${only.id}`,
      )
    ).expect(200);
    // Subtotal 1_000_000 - 150_000 net notes; the placement invoice's note counts for nothing.
    expect(res.body.items[0]).toMatchObject({
      invoicedPaise: 1_000_000,
      noteAdjustmentPaise: -150_000,
      revenuePaise: 850_000,
      expectedFeePaise: 950_000,
    });
  });

  it('ignores a write-off on a placement invoice (T-1163)', async () => {
    const { boss, manager } = await build();
    const only = await client(manager);
    await invoice(only.id, boss.id, { total: 236_000 });
    const placement = await invoice(only.id, boss.id, {
      kind: 'PLACEMENT',
      total: 118_000,
    });
    await writeOff(placement.id, 118_000, 'APPROVED', boss.id);
    const res = await (
      await get(
        boss,
        `/payroll-profitability?month=${MONTH}&clientId=${only.id}`,
      )
    ).expect(200);
    expect(res.body.items[0]).toMatchObject({
      invoicedPaise: 200_000,
      writtenOffPaise: 0,
      revenuePaise: 200_000,
    });
  });

  it('lists a client billed with nobody deployed and a client deployed with no invoice', async () => {
    const { boss, manager, otherManager, second } = await build();
    const billedOnly = await client(manager);
    await invoice(billedOnly.id, boss.id, { total: 236_000 });
    const res = await (
      await get(manager, `/payroll-profitability?month=${MONTH}`)
    ).expect(200);
    const row = (res.body.items as { clientId: string }[]).find(
      (r) => r.clientId === billedOnly.id,
    );
    expect(row).toMatchObject({
      headcount: 0,
      sites: '',
      invoicedPaise: 200_000,
      revenuePaise: 200_000,
      payrollCostPaise: 0,
      feeMarginPaise: 200_000,
      marginBasisPoints: 10000,
      outstandingPaise: 236_000,
    });
    // The other Manager's client has people and no invoice: a loss and no ratio.
    const cost = await (
      await get(otherManager, `/payroll-profitability?month=${MONTH}`)
    ).expect(200);
    expect(cost.body.items[0]).toMatchObject({
      clientId: second.id,
      invoicedPaise: 0,
      revenuePaise: 0,
      payrollCostPaise: 1_800_000,
      employerCostPaise: 100_000,
      feeMarginPaise: -1_900_000,
      marginBasisPoints: null,
      outstandingPaise: 0,
    });
  });

  it('shows a Manager only their clients and the Owner and Accounts every client', async () => {
    const { boss, accounts, otherManager, first, second } = await build();
    for (const user of [boss, accounts]) {
      const a = await (
        await get(
          user,
          `/payroll-profitability?month=${MONTH}&clientId=${first.id}`,
        )
      ).expect(200);
      expect(a.body.total).toBe(1);
      const b = await (
        await get(
          user,
          `/payroll-profitability?month=${MONTH}&clientId=${second.id}`,
        )
      ).expect(200);
      expect(b.body.total).toBe(1);
      expect(b.body.items[0]).toMatchObject({ headcount: 2, invoicedPaise: 0 });
    }
    const hidden = await (
      await get(
        otherManager,
        `/payroll-profitability?month=${MONTH}&clientId=${first.id}`,
      )
    ).expect(200);
    expect(hidden.body).toMatchObject({ total: 0, items: [] });
    expect(hidden.body.totals).toMatchObject({
      revenuePaise: 0,
      outstandingPaise: 0,
    });
  });

  it('pages the rows, keeps the totals over every row and searches the client name', async () => {
    const { boss, manager, first } = await build();
    const extra = await client(manager);
    await invoice(extra.id, boss.id, { total: 236_000 });
    const page2 = await (
      await get(
        manager,
        `/payroll-profitability?month=${MONTH}&pageSize=1&page=2`,
      )
    ).expect(200);
    expect(page2.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.totals.invoicedPaise).toBe(1_700_000);
    const past = await (
      await get(manager, `/payroll-profitability?month=${MONTH}&page=9`)
    ).expect(200);
    expect(past.body).toMatchObject({ total: 2, items: [] });
    const byName = await (
      await get(
        manager,
        `/payroll-profitability?month=${MONTH}&q=${first.name}`,
      )
    ).expect(200);
    expect(byName.body.total).toBe(1);
    const wildcard = await (
      await get(manager, `/payroll-profitability?month=${MONTH}&q=%25`)
    ).expect(200);
    expect(wildcard.body.total).toBe(0);
  });

  it('is empty for a month with no deployment and no invoice', async () => {
    const { manager } = await build();
    const res = await (
      await get(manager, '/payroll-profitability?month=2031-12')
    ).expect(200);
    expect(res.body).toMatchObject({ total: 0, items: [] });
    expect(res.body.totals).toMatchObject({
      headcount: 0,
      feeMarginPaise: 0,
      marginBasisPoints: null,
    });
  });

  it('refuses TL and Recruiter and a bad month', async () => {
    const { tl, recruiter, boss } = await org();
    await (await get(tl, `/payroll-profitability?month=${MONTH}`)).expect(403);
    await (
      await get(recruiter, `/payroll-profitability?month=${MONTH}`)
    ).expect(403);
    await (await get(boss, '/payroll-profitability')).expect(400);
    await (await get(boss, '/payroll-profitability?month=2032-13')).expect(400);
    await (
      await get(boss, `/payroll-profitability?month=${MONTH}&clientId=nope`)
    ).expect(400);
  });

  describe('export (T-1034)', () => {
    type Report = {
      items: Record<string, string | number | null>[];
      totals: Record<string, number | null>;
      total: number;
    };

    /** The screen's read, every row on one page. */
    const screen = async (user: TestUser, extra = '') =>
      (
        await (
          await get(
            user,
            `/payroll-profitability?month=${MONTH}&pageSize=100${extra}`,
          )
        ).expect(200)
      ).body as Report;

    async function download(
      user: TestUser,
      format: 'CSV' | 'XLSX',
      extra = '',
      month = MONTH,
    ) {
      const cookie = await sessionFor(user);
      return http()
        .get(
          `/api/v1/payroll-profitability/export?month=${month}&format=${format}${extra}`,
        )
        .set('Cookie', cookie)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });
    }

    const rupees = (paise: number) => (paise / 100).toFixed(2);
    const percent = (bp: number | null) =>
      bp === null ? '' : (bp / 100).toFixed(2);
    const code = (n: number) => `CLI-${String(n).padStart(4, '0')}`;

    /** The cells the screen's rows and totals must give, as CSV text. */
    function expected(report: Report): string[][] {
      const figs = (f: Record<string, string | number | null>) => [
        String(f.headcount),
        String(f.payslipCount),
        rupees(Number(f.invoicedPaise)),
        rupees(Number(f.writtenOffPaise)),
        rupees(Number(f.noteAdjustmentPaise)),
        rupees(Number(f.expectedFeePaise)),
        rupees(Number(f.revenuePaise)),
        rupees(Number(f.payrollCostPaise)),
        rupees(Number(f.employerCostPaise)),
        rupees(Number(f.extrasCostPaise)),
        rupees(Number(f.extrasMarkupPaise)),
        rupees(Number(f.feeMarginPaise)),
        percent(f.marginBasisPoints as number | null),
        rupees(Number(f.outstandingPaise)),
      ];
      return [
        ...report.items.map((r) => [
          String(r.clientName),
          code(Number(r.clientCode)),
          String(r.sites),
          ...figs(r),
        ]),
        [`All ${report.total} clients`, '', '', ...figs(report.totals)],
      ];
    }

    const csvText = (res: request.Response) =>
      (res.body as Buffer).toString('utf8').replace('﻿', '');
    const csvRows = (res: request.Response) =>
      parseCsv(csvText(res))
        .slice(1)
        .map((r) => r.fields);

    /** Numbers read back from Excel lose trailing zeros: compare numbers as numbers. */
    const sameCell = (a: string, b: string) =>
      a === b || (a !== '' && b !== '' && Number(a) === Number(b));

    it('gives a CSV whose rows and totals equal the screen read, for the Owner, the Manager and Accounts', async () => {
      const { boss, accounts, manager, first, second } = await build();
      for (const user of [boss, accounts]) {
        const res = await download(user, 'CSV', `&clientId=${first.id}`);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain(
          `payroll-profitability-${MONTH}.csv`,
        );
        expect(csvRows(res)).toEqual(
          expected(await screen(user, `&clientId=${first.id}`)),
        );
        const other = await download(user, 'CSV', `&clientId=${second.id}`);
        expect(csvRows(other)).toEqual(
          expected(await screen(user, `&clientId=${second.id}`)),
        );
      }
      const rows = csvRows(await download(manager, 'CSV'));
      expect(rows).toEqual(expected(await screen(manager)));
      expect(rows).toHaveLength(2);
      // Revenue 1_000_000 - 100_000 written off; payroll 5_150_000 less 40_000 unpaid leave is cost.
      expect(rows[0].slice(3, 11)).toEqual([
        '3',
        '2',
        '15000.00',
        '1000.00',
        '0.00',
        '0.00',
        '14000.00',
        '51100.00',
      ]);
      expect(rows[1][0]).toBe('All 1 clients');
    });

    it('gives an Excel file with the same rows as the CSV', async () => {
      const { manager, boss, first } = await build();
      // The Owner sees every client in the shared database, so the Owner's file is pinned to this test's client.
      for (const [user, only] of [
        [manager, ''],
        [boss, `&clientId=${first.id}`],
      ] as const) {
        const csv = csvRows(await download(user, 'CSV', only));
        const res = await download(user, 'XLSX', only);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
        expect(res.headers['content-disposition']).toContain(
          `payroll-profitability-${MONTH}.xlsx`,
        );
        const sheet = readXlsx(res.body as Buffer)
          .slice(1)
          .map((r) => r.fields);
        expect(sheet).toHaveLength(csv.length);
        csv.forEach((row, i) =>
          row.forEach((cell, j) =>
            expect(sameCell(sheet[i][j] ?? '', cell)).toBe(true),
          ),
        );
      }
    });

    it('keeps a Manager to their own clients and refuses roles that cannot read the report', async () => {
      const { manager, otherManager, tl, recruiter, second, first } =
        await build();
      // A client of another Manager is absent: only a zero totals row.
      const hidden = csvRows(
        await download(manager, 'CSV', `&clientId=${second.id}`),
      );
      expect(hidden).toEqual(
        expected(await screen(manager, `&clientId=${second.id}`)),
      );
      expect(hidden).toHaveLength(1);
      expect(hidden[0][0]).toBe('All 0 clients');
      expect(hidden[0][3]).toBe('0');
      const mine = csvRows(await download(otherManager, 'CSV'));
      expect(mine.map((r) => r[0])).not.toContain(first.name);
      expect(mine).toEqual(expected(await screen(otherManager)));
      for (const user of [tl, recruiter]) {
        expect((await download(user, 'CSV')).status).toBe(403);
        expect((await download(user, 'XLSX')).status).toBe(403);
      }
    });

    it('applies the search like the screen and refuses a bad month, client or format and a page parameter', async () => {
      const { manager, boss, first } = await build();
      const q = `&q=${encodeURIComponent(first.name)}`;
      const res = await download(manager, 'CSV', q);
      expect(csvRows(res)).toEqual(expected(await screen(manager, q)));
      expect(csvRows(res)).toHaveLength(2);
      const none = await download(manager, 'CSV', '&q=zzz-no-such-client');
      expect(csvRows(none)).toHaveLength(1);
      expect((await download(boss, 'CSV', '', '2032-13')).status).toBe(400);
      expect((await download(boss, 'CSV', '&clientId=nope')).status).toBe(400);
      const cookie = await sessionFor(boss);
      for (const query of [
        `month=${MONTH}&format=PDF`,
        `month=${MONTH}&format=CSV&page=2`,
        `month=${MONTH}&format=CSV&pageSize=5`,
        `month=${MONTH}`,
        'format=CSV',
      ]) {
        await http()
          .get(`/api/v1/payroll-profitability/export?${query}`)
          .set('Cookie', cookie)
          .expect(400);
      }
    });

    it('is only a zero totals row for a month with nothing, with an empty margin cell', async () => {
      const { manager } = await build();
      const rows = csvRows(await download(manager, 'CSV', '', '2031-12'));
      expect(rows).toEqual([
        [
          'All 0 clients',
          '',
          '',
          '0',
          '0',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '',
          '0.00',
        ],
      ]);
      const xlsx = readXlsx(
        (await download(manager, 'XLSX', '', '2031-12')).body as Buffer,
      );
      expect(xlsx).toHaveLength(2);
    });

    it('quotes commas and quotes and defuses a leading formula in client and site names', async () => {
      const { manager, first, boss } = await build();
      const name = '=Deepa, "Sons" Ltd';
      await prisma.client.update({ where: { id: first.id }, data: { name } });
      await prisma.employeeDeployment.updateMany({
        where: { clientId: first.id, site: 'Nashik' },
        data: { site: '@Nashik, "North"' },
      });
      const res = await download(manager, 'CSV');
      const text = csvText(res);
      expect(text).toContain(`"'=Deepa, ""Sons"" Ltd"`);
      expect(text).toContain(`@Nashik, ""North""`);
      expect(csvRows(res).map((r) => r[0])).toContain(`'${name}`);
      // The screen shows the name as stored.
      const onScreen = await screen(manager);
      expect(onScreen.items.map((r) => r.clientName)).toContain(name);
      // Excel keeps it as text with no guard character.
      const xlsx = readXlsx(
        (await download(boss, 'XLSX', `&clientId=${first.id}`)).body as Buffer,
      );
      expect(xlsx.map((r) => r.fields[0])).toContain(name);
    });
  });
});
