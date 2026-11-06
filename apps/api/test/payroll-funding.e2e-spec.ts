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
  createPaymentRow,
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
      kind?: 'STAFFING' | 'PLACEMENT';
      billingMonth?: string;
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
        kind: options.kind ?? 'PLACEMENT',
        ...(options.billingMonth && {
          billingMonth: toDbDate(options.billingMonth),
        }),
        createdById,
      },
      select: { id: true },
    });
  };

  const deposit = (
    clientId: string,
    by: string,
    kind: 'ADVANCE' | 'SECURITY_DEPOSIT',
  ) =>
    prisma.clientDeposit.create({
      data: { clientId, kind, title: 'Deepa deposit', openedById: by },
      select: { id: true },
    });

  const entry = (
    depositId: string,
    by: string,
    kind: 'RECEIVED' | 'OFFSET' | 'REFUND' | 'REVERSAL',
    deltaPaise: number,
    extra: { invoiceId?: string; reversesId?: string } = {},
  ) =>
    prisma.clientDepositEntry.create({
      data: {
        depositId,
        kind,
        deltaPaise,
        occurredOn: day('2032-07-01'),
        createdById: by,
        ...extra,
      },
      select: { id: true },
    });

  const advance = async (clientId: string, by: string, paise: number) => {
    const d = await deposit(clientId, by, 'ADVANCE');
    await entry(d.id, by, 'RECEIVED', paise);
    return d;
  };

  const cashPayment = (
    invoiceId: string,
    by: string,
    amountPaise: number,
    tdsPaise = 0,
    archived = false,
  ) =>
    createPaymentRow(prisma, {
      data: {
        invoiceId,
        amountPaise,
        tdsPaise,
        receivedOn: day('2032-07-12'),
        method: 'BANK_TRANSFER',
        recordedById: by,
        ...(archived && { archivedAt: new Date() }),
      },
    });

  const post = async (user: TestUser, path: string, body: object) => {
    const cookie = await sessionFor(user);
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  };

  /** First client: need 5_600_000. Second: one person, need 1_100_000. */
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
    return { ...people, first, second };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const mine = { payslip: { userId: { in: userIds } } };
    await prisma.payslipDisbursementEvent.deleteMany({
      where: { disbursement: mine },
    });
    await prisma.payslipDisbursement.deleteMany({ where: mine });
    await prisma.payslipApprovalEvent.deleteMany({ where: mine });
    await prisma.payment.deleteMany({ where: { invoice: { client: owned } } });
    await prisma.receipt.deleteMany({ where: { client: owned } });
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" DISABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDepositEntry.deleteMany({
      where: { deposit: { client: owned }, kind: 'REVERSAL' },
    });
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

  it('counts advance balance after refunds, reversals and offsets, and ignores a security deposit', async () => {
    const { boss, manager, first } = await build();
    const adv = await deposit(first.id, boss.id, 'ADVANCE');
    await entry(adv.id, boss.id, 'RECEIVED', 2_500_000);
    await entry(adv.id, boss.id, 'REFUND', -300_000);
    const typo = await entry(adv.id, boss.id, 'RECEIVED', 100_000);
    await entry(adv.id, boss.id, 'REVERSAL', -100_000, { reversesId: typo.id });
    const sec = await deposit(first.id, boss.id, 'SECURITY_DEPOSIT');
    await entry(sec.id, boss.id, 'RECEIVED', 5_000_000);
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(res.body.items[0]).toMatchObject({
      clientId: first.id,
      advanceBalancePaise: 2_200_000,
      prefundedPaise: 0,
      requiredPaise: 5_600_000,
      shortagePaise: 3_400_000,
    });
  });

  it('counts only cash and advance applied on the staffing invoice of the work month', async () => {
    const { boss, manager, first } = await build();
    const adv = await advance(first.id, boss.id, 2_000_000);
    // The work month's staffing invoice: cash 500_000 (TDS 50_000 is not cash), a reversed payment, and settled
    // 700_000 in all (a write-off made up the rest). Dated after the month, keyed to it by billingMonth.
    const july = await invoice(first.id, boss.id, {
      kind: 'STAFFING',
      billingMonth: '2032-07-01',
      date: '2032-08-01',
      settled: 700_000,
    });
    await cashPayment(july.id, boss.id, 500_000, 50_000);
    await cashPayment(july.id, boss.id, 300_000, 0, true);
    // 400_000 of the advance went to this invoice; another 50_000 offset was reversed.
    await entry(adv.id, boss.id, 'OFFSET', -400_000, { invoiceId: july.id });
    const off = await entry(adv.id, boss.id, 'OFFSET', -50_000, {
      invoiceId: july.id,
    });
    await entry(adv.id, boss.id, 'REVERSAL', 50_000, {
      invoiceId: july.id,
      reversesId: off.id,
    });
    // Not counted: a paid placement invoice dated in the month, a staffing invoice dated in July for August,
    // one for June, a void one.
    const placement = await invoice(first.id, boss.id, { settled: 1_180_000 });
    await cashPayment(placement.id, boss.id, 900_000);
    const august = await invoice(first.id, boss.id, {
      kind: 'STAFFING',
      billingMonth: '2032-08-01',
      date: '2032-07-31',
      settled: 400_000,
    });
    await cashPayment(august.id, boss.id, 400_000);
    const june = await invoice(first.id, boss.id, {
      kind: 'STAFFING',
      billingMonth: '2032-06-01',
      date: '2032-07-02',
      settled: 111_111,
    });
    await cashPayment(june.id, boss.id, 111_111);
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    // Advance left 2_000_000 - 400_000 = 1_600_000; prefunded 500_000 cash + 400_000 applied.
    expect(res.body.items[0]).toMatchObject({
      advanceBalancePaise: 1_600_000,
      prefundedPaise: 900_000,
      fundsPaise: 2_500_000,
      shortagePaise: 3_100_000,
    });
  });

  it('shows an archived client that still holds a balance', async () => {
    const { boss, manager } = await build();
    const gone = await client(manager);
    await advance(gone.id, boss.id, 300_000);
    await prisma.client.update({
      where: { id: gone.id },
      data: { archivedAt: new Date(), archivedById: boss.id },
    });
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}&clientId=${gone.id}`)
    ).expect(200);
    expect(res.body.items[0]).toMatchObject({
      clientId: gone.id,
      surplusPaise: 300_000,
      headcount: 0,
    });
  });

  it('lowers exposure when a bank payment is reversed and ignores a failed one', async () => {
    // A paid month must be in the past, so this case uses May 1999.
    const { boss, tl, accounts, manager } = await org();
    const own = await client(manager);
    const person = await createDeepa('RECRUITER', tl.id);
    await deploy(own.id, person.id, boss.id, 'Goa', '1999-01-01');
    const slip = await prisma.payslip.create({
      data: {
        userId: person.id,
        generatedById: boss.id,
        month: new Date('1999-05-01T00:00:00.000Z'),
        grossPaise: 1_000_000,
        approvedAt: new Date(),
        approvedById: accounts.id,
      },
      select: { id: true },
    });
    const today = new Date().toISOString().slice(0, 10);
    const paid = await post(accounts, '/payroll-disbursements', {
      payslipId: slip.id,
      outcome: 'PAID',
      amountPaise: 600_000,
      reference: `UTR-${randomUUID().slice(0, 8)}`,
      paidOn: today,
    });
    expect(paid.body).toMatchObject({ id: expect.any(String) });
    const failed = await post(accounts, '/payroll-disbursements', {
      payslipId: slip.id,
      outcome: 'FAILED',
      amountPaise: 100_000,
      reference: `UTR-${randomUUID().slice(0, 8)}`,
      paidOn: today,
      reason: 'Account closed',
    });
    expect(failed.body).toMatchObject({ id: expect.any(String) });
    const read = async () =>
      (await (await get(manager, '/payroll-funding?month=1999-05')).expect(200))
        .body.items[0];
    expect(await read()).toMatchObject({
      clientId: own.id,
      disbursedPaise: 600_000,
      exposurePaise: 600_000,
    });
    const rev = await post(
      accounts,
      `/payroll-disbursements/${paid.body.id}/reverse`,
      { reason: 'Bank returned it' },
    );
    expect(rev.body).toMatchObject({ id: expect.any(String) });
    expect(await read()).toMatchObject({ disbursedPaise: 0, exposurePaise: 0 });
  });

  it('never lets one client surplus cover another shortage, and keeps totals whole under shortageOnly', async () => {
    const { boss, manager, first } = await build();
    const rich = await client(manager);
    await advance(rich.id, boss.id, 700_000);
    const all = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(all.body.total).toBe(2);
    expect(all.body.totals).toMatchObject({
      requiredPaise: 5_600_000,
      fundsPaise: 700_000,
      shortagePaise: 5_600_000,
      surplusPaise: 700_000,
      shortClients: 1,
    });
    const short = await (
      await get(manager, `/payroll-funding?month=${MONTH}&shortageOnly=true`)
    ).expect(200);
    expect(short.body.total).toBe(1);
    expect(
      short.body.items.map((r: { clientId: string }) => r.clientId),
    ).toEqual([first.id]);
    expect(short.body.totals).toEqual(all.body.totals);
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

  it('hides another Manager’s advance and invoices from the totals', async () => {
    const { boss, manager, otherManager, first, second } = await build();
    await advance(first.id, boss.id, 123_000);
    await advance(second.id, boss.id, 456_000);
    const mine = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(mine.body.totals.advanceBalancePaise).toBe(123_000);
    const theirs = await (
      await get(otherManager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(theirs.body.totals.advanceBalancePaise).toBe(456_000);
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
