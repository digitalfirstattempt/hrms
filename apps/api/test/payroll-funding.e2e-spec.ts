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

const MONTH = '2032-07';
const MONTH_DATE = new Date('2032-07-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Payroll funding (e2e)', () => {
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
    const date = options.date ?? '2032-07-10';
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
        dueDate: toDbDate('2032-08-31'),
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

  const advance = async (clientId: string, by: string, paise: number) => {
    const d = await prisma.clientDeposit.create({
      data: {
        clientId,
        kind: 'ADVANCE',
        title: 'Deepa advance',
        openedById: by,
      },
      select: { id: true },
    });
    await prisma.clientDepositEntry.create({
      data: {
        depositId: d.id,
        kind: 'RECEIVED',
        deltaPaise: paise,
        occurredOn: day('2032-07-01'),
        createdById: by,
      },
    });
  };

  /** First client: 2 people, need 3_000_000 + 400_000 net and 360_000 employer; second: one person. */
  async function build() {
    const people = await org();
    const { boss, manager, otherManager } = people;
    const first = await client(manager);
    const second = await client(otherManager);
    const [e1, e2, e3] = await Promise.all(
      [0, 1, 2].map(() => createDeepa('RECRUITER', people.tl.id)),
    );
    await deploy(first.id, e1.id, boss.id, 'Pune', '2032-01-01');
    await deploy(first.id, e2.id, boss.id, 'Pune', '2032-01-01');
    await deploy(second.id, e3.id, boss.id, 'Goa', '2032-01-01');
    // net = 3_000_000 + 100_000 - 40_000 - 60_000 = 3_000_000
    await payslip(e1.id, boss.id, {
      grossPaise: 3_000_000,
      earningsPaise: 100_000,
      unpaidLeavePaise: 40_000,
      deductionsPaise: 60_000,
      employerContributionsPaise: 360_000,
      disbursedPaise: 1_000_000,
      disbursementState: 'PART_PAID',
    });
    await payslip(e2.id, boss.id, {
      grossPaise: 2_000_000,
      employerContributionsPaise: 240_000,
    });
    await payslip(e2.id, boss.id, {
      grossPaise: 999_999,
      archivedAt: new Date(),
    });
    await payslip(e3.id, boss.id, {
      grossPaise: 1_000_000,
      employerContributionsPaise: 100_000,
    });
    // First client: advance 2_000_000 and 500_000 already received on a July invoice.
    await advance(first.id, boss.id, 2_000_000);
    await invoice(first.id, boss.id, { settled: 500_000 });
    await invoice(first.id, boss.id, { date: '2032-06-30', settled: 999_999 });
    await invoice(first.id, boss.id, { status: 'VOID', settled: 999_999 });
    return { ...people, first, second };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" DISABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDepositEntry.deleteMany({
      where: { deposit: { client: owned } },
    });
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" ENABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDeposit.deleteMany({ where: { client: owned } });
    await prisma.invoice.deleteMany({ where: { client: owned } });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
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

  it('sets what the month needs against advances and prefunding, per client', async () => {
    const { manager, first } = await build();
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(res.body).toMatchObject({ month: MONTH, total: 1 });
    // Need: net 3_000_000 + 2_000_000, employer 600_000. Funds: advance 2_000_000 + received 500_000.
    expect(res.body.items[0]).toMatchObject({
      clientId: first.id,
      headcount: 2,
      payslipCount: 2,
      netPayPaise: 5_000_000,
      employerCostPaise: 600_000,
      requiredPaise: 5_600_000,
      advanceBalancePaise: 2_000_000,
      prefundedPaise: 500_000,
      fundsPaise: 2_500_000,
      shortagePaise: 3_100_000,
      surplusPaise: 0,
      disbursedPaise: 1_000_000,
      exposurePaise: 0,
    });
    expect(res.body.totals).toMatchObject({
      shortagePaise: 3_100_000,
      shortClients: 1,
    });
  });

  it('shows a surplus, a client with funds and nobody deployed, and filters shortages', async () => {
    const { boss, manager } = await build();
    const rich = await client(manager);
    await advance(rich.id, boss.id, 700_000);
    const all = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    const row = (all.body.items as { clientId: string }[]).find(
      (r) => r.clientId === rich.id,
    );
    expect(row).toMatchObject({
      headcount: 0,
      requiredPaise: 0,
      surplusPaise: 700_000,
      shortagePaise: 0,
    });
    const short = await (
      await get(manager, `/payroll-funding?month=${MONTH}&shortageOnly=true`)
    ).expect(200);
    expect(
      short.body.items.every(
        (r: { shortagePaise: number }) => r.shortagePaise > 0,
      ),
    ).toBe(true);
    expect(short.body.total).toBe(all.body.total - 1);
  });

  it('counts exposure when more is paid out than funds cover', async () => {
    const { otherManager, second } = await build();
    const dep = await prisma.employeeDeployment.findFirstOrThrow({
      where: { clientId: second.id },
      select: { userId: true },
    });
    await prisma.payslip.updateMany({
      where: { userId: dep.userId, month: MONTH_DATE, archivedAt: null },
      data: { disbursedPaise: 300_000, disbursementState: 'PART_PAID' },
    });
    const res = await (
      await get(otherManager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(res.body.items[0]).toMatchObject({
      clientId: second.id,
      requiredPaise: 1_100_000,
      fundsPaise: 0,
      shortagePaise: 1_100_000,
      disbursedPaise: 300_000,
      exposurePaise: 300_000,
    });
  });

  it('keeps a Manager to their clients, lets Owner and Accounts see all, and refuses TL and Recruiter', async () => {
    const { boss, accounts, tl, recruiter, otherManager, first } =
      await build();
    for (const user of [boss, accounts]) {
      const res = await (
        await get(user, `/payroll-funding?month=${MONTH}&clientId=${first.id}`)
      ).expect(200);
      expect(res.body.total).toBe(1);
    }
    const hidden = await (
      await get(
        otherManager,
        `/payroll-funding?month=${MONTH}&clientId=${first.id}`,
      )
    ).expect(200);
    expect(hidden.body).toMatchObject({ total: 0, items: [] });
    await (await get(tl, `/payroll-funding?month=${MONTH}`)).expect(403);
    await (await get(recruiter, `/payroll-funding?month=${MONTH}`)).expect(403);
  });

  it('validates the query and pages', async () => {
    const { boss } = await build();
    await (await get(boss, '/payroll-funding?month=2032-13')).expect(400);
    await (
      await get(boss, `/payroll-funding?month=${MONTH}&pageSize=0`)
    ).expect(400);
    const p = await (
      await get(boss, `/payroll-funding?month=${MONTH}&pageSize=1&page=1`)
    ).expect(200);
    expect(p.body.items.length).toBeLessThanOrEqual(1);
    expect(p.body.total).toBeGreaterThanOrEqual(2);
  });
});
