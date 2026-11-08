import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { fundingShortages } from './../src/payroll-funding/funding-alert.js';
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

// Payroll of 2032-09 is paid out on 2032-10-07 (the Owner's payout day, 7 by default).
const MONTH = '2032-09';
const MONTH_DATE = new Date('2032-09-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const NEED = 1_100_000;
const CTX = { today: '2032-10-03', payoutDay: 7, alertDays: 5 };

describe('Funding promises and the shortage alert (T-1162, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  async function call(
    method: 'get' | 'post',
    user: TestUser,
    path: string,
    body?: object,
  ) {
    const cookie = await sessionFor(user);
    const test = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    if (method === 'post') {
      return test.set('X-Requested-With', 'fetch').send(body ?? {});
    }
    return test;
  }

  const ok = async (...args: Parameters<typeof call>) => {
    const res = await call(...args);
    expect(res.status).toBe(200);
    return res;
  };

  /** A client of `manager` with one deployed person: need 1_100_000, no funds, so the whole need is short. */
  async function build() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const person = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Promise ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.employeeDeployment.create({
      data: {
        clientId: client.id,
        userId: person.id,
        createdById: boss.id,
        site: 'Pune',
        startsOn: day('2032-01-01'),
        status: 'ACTIVE',
      },
    });
    await prisma.payslip.create({
      data: {
        userId: person.id,
        generatedById: boss.id,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        employerContributionsPaise: 100_000,
      },
    });
    return { boss, manager, otherManager, tl, accounts, recruiter, client };
  }

  const row = async (user: TestUser, clientId: string) => {
    const res = await ok(
      'get',
      user,
      `/payroll-funding?month=${MONTH}&clientId=${clientId}`,
    );
    return res.body as {
      payoutOn: string;
      alertDays: number;
      items: Record<string, unknown>[];
      totals: Record<string, number>;
    };
  };

  const shortages = (user: TestUser) =>
    prisma.$transaction((tx) =>
      fundingShortages(
        tx,
        {
          id: user.id,
          role: user.role,
          reportsToId: null,
          agencyId: BOOTSTRAP_AGENCY_ID,
        },
        CTX,
        3,
      ),
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientFundingPromise.deleteMany({ where: { client: owned } });
    await prisma.payment.deleteMany({ where: { invoice: { client: owned } } });
    await prisma.receipt.deleteMany({ where: { client: owned } });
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

  it('moves a shortage to expected when a promise is due by the payout day, and back when it is cancelled', async () => {
    const { manager, client } = await build();
    let report = await row(manager, client.id);
    expect(report.payoutOn).toBe('2032-10-07');
    expect(report.alertDays).toBe(5);
    expect(report.items[0]).toMatchObject({
      shortagePaise: NEED,
      promisedPaise: 0,
      expectedPaise: 0,
      uncoveredPaise: NEED,
      nextPromiseOn: null,
    });

    const made = await call('post', manager, '/payroll-funding/promises', {
      clientId: client.id,
      month: MONTH,
      amountPaise: 400_000,
      expectedOn: '2032-10-05',
      note: 'Finance said Friday',
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      amountPaise: 400_000,
      month: MONTH,
      expectedOn: '2032-10-05',
      archivedAt: null,
    });
    report = await row(manager, client.id);
    expect(report.items[0]).toMatchObject({
      shortagePaise: NEED,
      promisedPaise: 400_000,
      expectedPaise: 400_000,
      uncoveredPaise: NEED - 400_000,
      nextPromiseOn: '2032-10-05',
    });
    expect(report.totals).toMatchObject({
      expectedPaise: 400_000,
      uncoveredPaise: NEED - 400_000,
    });

    const cancelled = await call(
      'post',
      manager,
      `/payroll-funding/promises/${made.body.id}/cancel`,
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.archivedAt).not.toBeNull();
    report = await row(manager, client.id);
    expect(report.items[0]).toMatchObject({
      promisedPaise: 0,
      expectedPaise: 0,
      uncoveredPaise: NEED,
    });
    const again = await call(
      'post',
      manager,
      `/payroll-funding/promises/${made.body.id}/cancel`,
    );
    expect(again.status).toBe(404);
  });

  it('never expects more than the shortage, and does not expect a promise dated after the payout day', async () => {
    const { manager, client } = await build();
    await call('post', manager, '/payroll-funding/promises', {
      clientId: client.id,
      month: MONTH,
      amountPaise: 5_000_000,
      expectedOn: '2032-10-06',
    }).then((r) => expect(r.status).toBe(201));
    let report = await row(manager, client.id);
    expect(report.items[0]).toMatchObject({
      promisedPaise: 5_000_000,
      expectedPaise: NEED,
      uncoveredPaise: 0,
    });

    const { manager: m2, client: c2 } = await build();
    await call('post', m2, '/payroll-funding/promises', {
      clientId: c2.id,
      month: MONTH,
      amountPaise: 900_000,
      expectedOn: '2032-10-20',
    }).then((r) => expect(r.status).toBe(201));
    report = await row(m2, c2.id);
    expect(report.items[0]).toMatchObject({
      promisedPaise: 900_000,
      expectedPaise: 0,
      uncoveredPaise: NEED,
      nextPromiseOn: '2032-10-20',
    });
  });

  it('does not expect a lapsed promise (its day has passed)', async () => {
    const { boss, manager, client } = await build();
    await prisma.clientFundingPromise.create({
      data: {
        clientId: client.id,
        month: MONTH_DATE,
        amountPaise: 600_000,
        expectedOn: day('2026-01-05'),
        createdById: boss.id,
      },
    });
    const report = await row(manager, client.id);
    expect(report.items[0]).toMatchObject({
      promisedPaise: 600_000,
      expectedPaise: 0,
      uncoveredPaise: NEED,
      nextPromiseOn: null,
    });
  });

  it('alerts for a shortage inside the lead time and stops once a promise covers it', async () => {
    const { boss, manager, client } = await build();
    let found = await shortages(manager);
    expect(found.total).toBe(1);
    expect(found.items[0]).toMatchObject({
      clientId: client.id,
      month: MONTH,
      payoutOn: '2032-10-07',
    });

    await prisma.clientFundingPromise.create({
      data: {
        clientId: client.id,
        month: MONTH_DATE,
        amountPaise: 500_000,
        expectedOn: day('2032-10-05'),
        createdById: boss.id,
      },
    });
    // Part covered: still short of 600_000, so still in the alert.
    found = await shortages(manager);
    expect(found.total).toBe(1);
    await prisma.clientFundingPromise.create({
      data: {
        clientId: client.id,
        month: MONTH_DATE,
        amountPaise: 600_000,
        expectedOn: day('2032-10-06'),
        createdById: boss.id,
      },
    });
    found = await shortages(manager);
    expect(found.total).toBe(0);
  });

  it('nets a promise against money received since it was made, so the rest still alerts', async () => {
    const { boss, manager, client } = await build();
    await prisma.clientFundingPromise.create({
      data: {
        clientId: client.id,
        month: MONTH_DATE,
        amountPaise: 600_000,
        expectedOn: day('2032-10-05'),
        createdById: boss.id,
      },
    });
    expect((await row(manager, client.id)).items[0]).toMatchObject({
      expectedPaise: 600_000,
    });
    const gst = Math.round((600_000 * 18) / 118);
    const invoice = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering('2032-09-10'),
        clientId: client.id,
        clientName: 'Deepa client',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: true,
        invoiceDate: toDbDate('2032-09-10'),
        dueDate: toDbDate('2032-09-30'),
        subtotalPaise: 600_000 - gst,
        gstRatePercent: 18,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: gst,
        totalPaise: 600_000,
        status: 'ISSUED',
        kind: 'STAFFING',
        billingMonth: MONTH_DATE,
        createdById: boss.id,
      },
      select: { id: true },
    });
    await createPaymentRow(prisma, {
      data: {
        invoiceId: invoice.id,
        amountPaise: 600_000,
        receivedOn: day('2032-09-20'),
        method: 'BANK_TRANSFER',
        recordedById: boss.id,
      },
    });
    const report = await row(manager, client.id);
    expect(report.items[0]).toMatchObject({
      shortagePaise: NEED - 600_000,
      promisedPaise: 600_000,
      expectedPaise: 0,
      uncoveredPaise: NEED - 600_000,
    });
    expect((await shortages(manager)).total).toBe(1);
  });

  it('does not alert before the lead time opens or after the payout day', async () => {
    const { manager } = await build();
    for (const today of ['2032-09-30', '2032-10-08']) {
      const found = await prisma.$transaction((tx) =>
        fundingShortages(
          tx,
          {
            id: manager.id,
            role: 'MANAGER',
            reportsToId: null,
            agencyId: BOOTSTRAP_AGENCY_ID,
          },
          { ...CTX, today },
        ),
      );
      expect(found.total).toBe(0);
    }
  });

  it('sends the alert kind to the Owner and Accounts only', async () => {
    const { boss, manager, accounts } = await build();
    const kinds = async (user: TestUser) => {
      const res = await ok('get', user, '/dashboard');
      return (res.body.alerts as { kind: string }[]).map((a) => a.kind);
    };
    expect(await kinds(boss)).toContain('FUNDING_SHORTAGES');
    expect(await kinds(accounts)).toContain('FUNDING_SHORTAGES');
    expect(await kinds(manager)).not.toContain('FUNDING_SHORTAGES');
  });

  it('keeps writes to the clients the caller may see, and validates the body', async () => {
    const { manager, otherManager, accounts, tl, recruiter, client } =
      await build();
    const body = {
      clientId: client.id,
      month: MONTH,
      amountPaise: 100_000,
      expectedOn: '2032-10-05',
    };
    // Another Manager's client is a 404, never a hint it exists.
    expect(
      (await call('post', otherManager, '/payroll-funding/promises', body))
        .status,
    ).toBe(404);
    expect(
      (await call('post', tl, '/payroll-funding/promises', body)).status,
    ).toBe(403);
    expect(
      (await call('post', recruiter, '/payroll-funding/promises', body)).status,
    ).toBe(403);
    expect(
      (await call('get', recruiter, `/payroll-funding/promises?month=${MONTH}`))
        .status,
    ).toBe(403);
    const made = await call(
      'post',
      accounts,
      '/payroll-funding/promises',
      body,
    );
    expect(made.status).toBe(201);
    // The Manager lists it, the other Manager sees nothing, and cannot cancel it.
    const mine = await ok(
      'get',
      manager,
      `/payroll-funding/promises?month=${MONTH}&clientId=${client.id}`,
    );
    expect(mine.body.total).toBe(1);
    const theirs = await ok(
      'get',
      otherManager,
      `/payroll-funding/promises?month=${MONTH}&clientId=${client.id}`,
    );
    expect(theirs.body.total).toBe(0);
    expect(
      (
        await call(
          'post',
          otherManager,
          `/payroll-funding/promises/${made.body.id}/cancel`,
        )
      ).status,
    ).toBe(404);

    for (const bad of [
      { ...body, amountPaise: 0 },
      { ...body, amountPaise: 2_000_000_001 },
      { ...body, amountPaise: 1.5 },
      { ...body, expectedOn: '2020-01-01' },
      { ...body, expectedOn: '2032-13-40' },
      { ...body, month: '2032-9' },
      { ...body, clientId: 'nope' },
      { ...body, note: 'x'.repeat(301) },
      { ...body, extra: true },
    ]) {
      expect(
        (await call('post', manager, '/payroll-funding/promises', bad)).status,
      ).toBe(400);
    }
    expect(
      (await call('get', manager, '/payroll-funding/promises?month=bad'))
        .status,
    ).toBe(400);
  });
});
