import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { parseCsv } from './../src/leads/lead-csv.js';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  createPaymentRow,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';
import { invoiceNumbering } from './invoice-fixture.js';

const MONTH = '2032-07';
const MONTH_DATE = new Date('2032-07-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Payroll funding (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;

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
        agencyId,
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
        agencyId,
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
    extra: { invoiceId?: string; reversesId?: string; occurredOn?: Date } = {},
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
    receivedOn = day('2032-07-12'),
  ) =>
    createPaymentRow(prisma, {
      data: {
        invoiceId,
        amountPaise,
        tdsPaise,
        receivedOn,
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
    agencyId = await useOwnAgency();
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
    await deleteAgencyPayroll(prisma, agencyId);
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
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('counts only advance received up to the end of the viewed month', async () => {
    const { boss, manager, first } = await build();
    const adv = await deposit(first.id, boss.id, 'ADVANCE');
    await entry(adv.id, boss.id, 'RECEIVED', 1_000_000);
    await entry(adv.id, boss.id, 'RECEIVED', 700_000, {
      occurredOn: day('2032-08-02'),
    });
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    expect(res.body.items[0]).toMatchObject({
      clientId: first.id,
      advanceBalancePaise: 1_000_000,
    });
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

  it('cuts cash, offsets and advances at month end, counting an entry dated on the last day', async () => {
    const { boss, manager, first } = await build();
    const adv = await deposit(first.id, boss.id, 'ADVANCE');
    await entry(adv.id, boss.id, 'RECEIVED', 1_000_000, {
      occurredOn: day('2032-07-31'),
    });
    await entry(adv.id, boss.id, 'RECEIVED', 500_000, {
      occurredOn: day('2032-08-01'),
    });
    const july = await invoice(first.id, boss.id, {
      kind: 'STAFFING',
      billingMonth: '2032-07-01',
      date: '2032-08-01',
      settled: 0,
    });
    await entry(adv.id, boss.id, 'OFFSET', -200_000, {
      invoiceId: july.id,
      occurredOn: day('2032-07-31'),
    });
    await entry(adv.id, boss.id, 'OFFSET', -300_000, {
      invoiceId: july.id,
      occurredOn: day('2032-08-01'),
    });
    await cashPayment(july.id, boss.id, 100_000, 0, false, day('2032-07-31'));
    await cashPayment(july.id, boss.id, 400_000, 0, false, day('2032-08-01'));
    const res = await (
      await get(manager, `/payroll-funding?month=${MONTH}`)
    ).expect(200);
    // Advance as of July 31: 1_000_000 - 200_000; prefunded 100_000 cash + 200_000 applied.
    expect(res.body.items[0]).toMatchObject({
      advanceBalancePaise: 800_000,
      prefundedPaise: 300_000,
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

  describe('export (T-1160)', () => {
    type Report = {
      items: Record<string, string | number>[];
      totals: Record<string, number>;
      total: number;
    };

    /** The screen's read, every row on one page. */
    const screen = async (user: TestUser, extra = '') =>
      (
        await (
          await get(
            user,
            `/payroll-funding?month=${MONTH}&pageSize=100${extra}`,
          )
        ).expect(200)
      ).body as Report;

    async function download(user: TestUser, extra = '', month = MONTH) {
      const cookie = await sessionFor(user);
      return http()
        .get(`/api/v1/payroll-funding/export?month=${month}${extra}`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });
    }

    const rupees = (paise: number | string) => (Number(paise) / 100).toFixed(2);
    const code = (n: number | string) => `CLI-${String(n).padStart(4, '0')}`;

    /** The cells the screen's rows and totals must give, as CSV text. */
    function expected(report: Report, shortageOnly = false): string[][] {
      const figs = (f: Record<string, string | number>) => [
        String(f.headcount),
        String(f.payslipCount),
        rupees(f.netPayPaise),
        rupees(f.employerCostPaise),
        rupees(f.requiredPaise),
        rupees(f.advanceBalancePaise),
        rupees(f.prefundedPaise),
        rupees(f.shortagePaise),
        rupees(f.surplusPaise),
        rupees(f.disbursedPaise),
        rupees(f.exposurePaise),
      ];
      return [
        ...report.items.map((r) => [
          String(r.clientName),
          code(r.clientCode),
          ...figs(r),
        ]),
        [
          shortageOnly
            ? 'All clients (not only those shown)'
            : `All ${report.total} clients`,
          '',
          ...figs(report.totals),
        ],
      ];
    }

    const csvRows = (res: request.Response) =>
      parseCsv((res.body as Buffer).toString('utf8').replace('﻿', ''))
        .slice(1)
        .map((r) => r.fields);

    it('gives a CSV whose rows and totals equal the screen read, for the Owner, the Manager and Accounts', async () => {
      const { boss, accounts, manager, first, second } = await build();
      await advance(first.id, boss.id, 700_000);
      for (const user of [boss, accounts]) {
        for (const c of [first, second]) {
          const only = `&clientId=${c.id}`;
          const res = await download(user, only);
          expect(res.status).toBe(200);
          expect(res.headers['content-type']).toContain('text/csv');
          expect(res.headers['content-disposition']).toContain(
            `payroll-funding-${MONTH}.csv`,
          );
          expect(csvRows(res)).toEqual(expected(await screen(user, only)));
        }
      }
      const rows = csvRows(await download(manager));
      expect(rows).toEqual(expected(await screen(manager)));
      expect(rows).toHaveLength(2);
      // Needed 5_600_000, advance 700_000: shortage 4_900_000.
      expect(rows[0].slice(2)).toEqual([
        '2',
        '2',
        '50000.00',
        '6000.00',
        '56000.00',
        '7000.00',
        '0.00',
        '49000.00',
        '0.00',
        '0.00',
        '0.00',
      ]);
      expect(rows[1][0]).toBe('All 1 clients');
    });

    it('keeps a Manager to their own clients and refuses roles that cannot read the report', async () => {
      const { manager, otherManager, tl, recruiter, first, second } =
        await build();
      const hidden = csvRows(await download(manager, `&clientId=${second.id}`));
      expect(hidden).toEqual(
        expected(await screen(manager, `&clientId=${second.id}`)),
      );
      expect(hidden).toHaveLength(1);
      expect(hidden[0][0]).toBe('All 0 clients');
      const mine = csvRows(await download(otherManager));
      expect(mine.map((r) => r[0])).not.toContain(first.name);
      expect(mine).toEqual(expected(await screen(otherManager)));
      for (const user of [tl, recruiter]) {
        expect((await download(user)).status).toBe(403);
      }
    });

    it('applies the search and the shortage filter like the screen, with totals over every client', async () => {
      const { boss, manager, first } = await build();
      const rich = await client(manager);
      await advance(rich.id, boss.id, 700_000);
      const q = `&q=${encodeURIComponent(first.name)}`;
      expect(csvRows(await download(manager, q))).toEqual(
        expected(await screen(manager, q)),
      );
      const short = '&shortageOnly=true';
      const res = await download(manager, short);
      const rows = csvRows(res);
      expect(rows).toEqual(expected(await screen(manager, short), true));
      // One client row, then the totals of both clients.
      expect(rows).toHaveLength(2);
      expect(rows[0][0]).toBe(first.name);
      expect(rows[1][0]).toBe('All clients (not only those shown)');
      expect(rows[1][10]).toBe('7000.00');
      expect(csvRows(await download(manager, '&q=zzz-no-such-client'))).toEqual(
        [expected(await screen(manager, '&q=zzz-no-such-client'))[0]],
      );
    });

    it('is only a zero totals row for a month with nothing, and refuses a bad month, client or page parameter', async () => {
      const { manager, boss } = await build();
      const rows = csvRows(await download(manager, '', '2031-12'));
      expect(rows).toEqual([
        ['All 0 clients', '', ...['0', '0', ...Array<string>(9).fill('0.00')]],
      ]);
      expect((await download(boss, '', '2032-13')).status).toBe(400);
      expect((await download(boss, '&clientId=nope')).status).toBe(400);
      const cookie = await sessionFor(boss);
      for (const query of [
        `month=${MONTH}&page=2`,
        `month=${MONTH}&pageSize=5`,
        `month=${MONTH}&format=XLSX`,
        'shortageOnly=true',
      ]) {
        await http()
          .get(`/api/v1/payroll-funding/export?${query}`)
          .set('Cookie', cookie)
          .expect(400);
      }
    });
  });
});
