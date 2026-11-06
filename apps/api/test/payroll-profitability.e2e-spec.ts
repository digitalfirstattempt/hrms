import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';
import { invoiceNumbering } from './invoice-fixture.js';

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

  /** An invoice of 1_180_000 with a subtotal of 1_000_000 (18% GST) unless `total` is given. */
  const invoice = (
    clientId: string,
    createdById: string,
    options: {
      date?: string;
      total?: number;
      settled?: number;
      status?: 'ISSUED' | 'VOID';
    } = {},
  ) => {
    const date = options.date ?? '2032-05-10';
    const total = options.total ?? 1_180_000;
    const gst = Math.round((total * 18) / 118);
    return prisma.invoice.create({
      data: {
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
    await prisma.invoiceWriteOff.deleteMany({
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
});
