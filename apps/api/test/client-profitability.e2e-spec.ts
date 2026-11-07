import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Cells = Record<string, string | number | null>;

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/**
 * Client profitability (T-835, F-102, D-231 to D-233). Every client carries this run's id in its
 * name and every request searches for it, so the numbers are exact in the shared database.
 */
describe('Client profitability report (e2e, T-835)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const candidateIds: string[] = [];
  const vendorIds: string[] = [];
  const invoiceIds: string[] = [];
  const today = indiaDay(new Date());
  const lastYear = addDays(today, -400);
  const edgeFrom = addDays(today, -100);
  const edgeTo = addDays(today, -90);

  const person = (role: Role, label: string, reportsToId: string | null) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  async function report(
    user: TestUser,
    extra: Record<string, string | number> = {},
  ) {
    return request(app.getHttpServer())
      .get('/api/v1/reports/CLIENT_PROFITABILITY')
      .query({ q: run, from: addDays(today, -30), to: today, ...extra })
      .set('Cookie', await sessionFor(user));
  }

  const rowsOf = (body: ReportResponse) =>
    Object.fromEntries(
      body.items.map((row) => {
        const cells: Cells = Object.fromEntries(
          body.columns.map((c, i) => [c.key, row.cells[i]]),
        );
        return [String(cells.client).split(' ')[2], cells];
      }),
    ) as Record<string, Cells>;
  const totalsOf = (body: ReportResponse): Cells =>
    Object.fromEntries(body.columns.map((c, i) => [c.key, body.totals[i]]));

  let c: {
    boss: TestUser;
    manager: TestUser;
    otherManager: TestUser;
    accounts: TestUser;
    tl: TestUser;
    recruiter: TestUser;
  };
  let vendorId: string;

  async function client(label: string, managerId: string) {
    const row = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: c.boss.id,
      },
      select: { id: true },
    });
    clientIds.push(row.id);
    return row.id;
  }

  /** Subtotal 1_000_000 on a total of 1_180_000 (18% GST) unless `total` is given. */
  async function invoice(
    clientId: string,
    total: number,
    options: { date?: string; status?: 'ISSUED' | 'VOID' } = {},
  ) {
    const gst = Math.round((total * 18) / 118);
    const date = options.date ?? today;
    const row = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(date),
        clientId,
        clientName: `Deepa ${run}`,
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: true,
        invoiceDate: toDbDate(date),
        dueDate: toDbDate(addDays(today, 30)),
        subtotalPaise: total - gst,
        gstRatePercent: 18,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: gst,
        totalPaise: total,
        status: options.status ?? 'ISSUED',
        createdById: c.accounts.id,
      },
      select: { id: true },
    });
    invoiceIds.push(row.id);
    return row.id;
  }

  async function writeOff(
    invoiceId: string,
    amountPaise: number,
    status: 'APPROVED' | 'PENDING' | 'REJECTED',
  ) {
    await prisma.invoiceWriteOff.create({
      data: {
        invoiceId,
        amountPaise,
        reason: 'Deepa',
        requestedById: c.accounts.id,
        status,
        ...(status !== 'PENDING'
          ? {
              decidedById: c.boss.id,
              decidedAt: new Date(),
              ...(status === 'REJECTED' ? { decisionNote: 'Deepa' } : {}),
            }
          : {}),
      },
    });
  }

  /** A placement at the client with one payout. */
  async function payout(
    clientId: string,
    label: string,
    amountPaise: number,
    status: 'DUE' | 'PAID' | 'CANCELLED',
    dueOn = today,
  ) {
    const requirement =
      (await prisma.requirement.findFirst({
        where: { clientId },
        select: { id: true },
      })) ??
      (await prisma.requirement.create({
        data: { clientId, title: `Deepa ${run}`, createdById: c.manager.id },
        select: { id: true },
      }));
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        phone: randomPhone(),
        ownerId: c.manager.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: c.manager.id,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(dueOn),
        createdById: c.manager.id,
      },
      select: { id: true },
    });
    await prisma.vendorPayout.create({
      data: {
        vendorId,
        joiningId: joining.id,
        kind: 'FLAT',
        flatPaise: amountPaise,
        amountPaise,
        dueOn: toDbDate(dueOn),
        status,
        ...(status === 'PAID'
          ? {
              paidPaise: amountPaise,
              paidOn: toDbDate(today),
              method: 'BANK_TRANSFER' as const,
              tdsPaise: 0,
              paidById: c.accounts.id,
            }
          : {}),
        ...(status === 'CANCELLED' ? { cancelledReason: 'Deepa left.' } : {}),
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const boss = await person('BOSS', 'boss', null);
    const manager = await person('MANAGER', 'manager', boss.id);
    const otherManager = await person('MANAGER', 'other manager', boss.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    const tl = await person('TL', 'tl', manager.id);
    const recruiter = await person('RECRUITER', 'recruiter', tl.id);
    c = { boss, manager, otherManager, accounts, tl, recruiter };

    vendorId = (
      await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} vendor`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: otherManager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    vendorIds.push(vendorId);

    const alpha = await client('Alpha', manager.id);
    const beta = await client('Beta', manager.id);
    const gamma = await client('Gamma', otherManager.id);

    // Alpha: invoiced 1_000_000 + 500_000 before GST; a void one and an old one are left out.
    const first = await invoice(alpha, 1_180_000);
    await invoice(alpha, 590_000);
    await invoice(alpha, 2_360_000, { status: 'VOID' });
    await invoice(alpha, 118_000, { date: lastYear });
    // 118_000 written off of 1_180_000 is a tenth: 100_000 before GST. The pending one is not counted.
    await writeOff(first, 118_000, 'APPROVED');
    await writeOff(first, 50_000, 'PENDING');
    // Payouts: 300_000 due + 200_000 paid count, a cancelled one and an old one do not.
    await payout(alpha, 'a1', 300_000, 'DUE');
    await payout(alpha, 'a2', 200_000, 'PAID');
    await payout(alpha, 'a3', 999_999, 'CANCELLED');
    await payout(alpha, 'a4', 700_000, 'DUE', lastYear);
    // Beta: a payout and no invoice is a loss with no margin.
    await payout(beta, 'b1', 100_000, 'DUE');
    // Gamma (the other Manager's): an invoice only.
    await invoice(gamma, 118_000);
    // Delta, far from the default window: the edges of a window are in, the days beside them out.
    const delta = await client('Delta', manager.id);
    const first_ = await invoice(delta, 1_180_000, { date: edgeFrom });
    await invoice(delta, 1_180_000, { date: addDays(edgeFrom, -1) });
    await invoice(delta, 590_000, { date: edgeTo });
    await invoice(delta, 590_000, { date: addDays(edgeTo, 1) });
    await writeOff(first_, 118_000, 'REJECTED');
    await payout(delta, 'd1', 10_000, 'DUE', edgeFrom);
    await payout(delta, 'd2', 20_000, 'PAID', edgeTo);
    await payout(delta, 'd3', 40_000, 'DUE', addDays(edgeTo, 1));
    await payout(delta, 'd4', 80_000, 'CANCELLED', edgeFrom);
  });

  afterAll(async () => {
    await prisma.invoiceWriteOff.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    await prisma.vendorPayoutPayment.deleteMany({
      where: { payout: { joiningId: { in: joiningIds } } },
    });
    await prisma.vendorPayoutAdjustment.deleteMany({
      where: { payout: { joiningId: { in: joiningIds } } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('works out revenue, payouts, profit and margin per client for the Owner', async () => {
    const res = await report(c.boss);
    expect(res.status).toBe(200);
    const body = res.body as ReportResponse;
    expect(body.title).toBe('Client profitability');
    expect(body.total).toBe(3);
    const rows = rowsOf(body);
    expect(rows.Alpha).toMatchObject({
      invoiced: 1_500_000,
      writtenOff: 100_000,
      revenue: 1_400_000,
      payouts: 500_000,
      profit: 900_000,
      margin: 6429,
    });
    expect(rows.Beta).toMatchObject({
      invoiced: 0,
      writtenOff: 0,
      revenue: 0,
      payouts: 100_000,
      profit: -100_000,
      margin: null,
    });
    expect(rows.Gamma).toMatchObject({
      revenue: 100_000,
      payouts: 0,
      profit: 100_000,
      margin: 10_000,
    });
    // Totals cover every matching client: revenue 1_500_000, payouts 600_000.
    expect(totalsOf(body)).toMatchObject({
      client: 'Total',
      revenue: 1_500_000,
      payouts: 600_000,
      profit: 900_000,
      margin: 6000,
    });
  });

  it('gives a Manager their own clients and Accounts every client, read only', async () => {
    const manager = (await report(c.manager)).body as ReportResponse;
    expect(Object.keys(rowsOf(manager)).sort()).toEqual(['Alpha', 'Beta']);
    // The payouts of the Manager's clients count in full, though another Manager owns the vendor (D-231).
    expect(totalsOf(manager)).toMatchObject({
      revenue: 1_400_000,
      payouts: 600_000,
    });
    const accounts = (await report(c.accounts)).body as ReportResponse;
    expect(Object.keys(rowsOf(accounts)).sort()).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ]);
  });

  it('refuses a TL and a Recruiter', async () => {
    expect((await report(c.tl)).status).toBe(403);
    expect((await report(c.recruiter)).status).toBe(403);
  });

  it('pages on the server and narrows by the window', async () => {
    const page = (await report(c.boss, { pageSize: 2, page: 2 }))
      .body as ReportResponse;
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
    const old = (
      await report(c.boss, {
        from: addDays(lastYear, -1),
        to: addDays(lastYear, 1),
      })
    ).body as ReportResponse;
    expect(rowsOf(old).Alpha).toMatchObject({
      revenue: 100_000,
      payouts: 700_000,
      profit: -600_000,
      margin: -60_000,
    });
  });

  it('counts both end days of the window and nothing beside them, leaves out cancelled payouts and unapproved write-offs', async () => {
    const body = (await report(c.boss, { from: edgeFrom, to: edgeTo }))
      .body as ReportResponse;
    expect(Object.keys(rowsOf(body))).toEqual(['Delta']);
    expect(rowsOf(body).Delta).toMatchObject({
      invoiced: 1_500_000,
      writtenOff: 0,
      revenue: 1_500_000,
      payouts: 30_000,
      profit: 1_470_000,
      margin: 9800,
    });
  });

  it('exports a CSV with the margin as a percent', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/CLIENT_PROFITABILITY/export')
      .query({ q: run, from: addDays(today, -30), to: today })
      .set('Cookie', await sessionFor(c.boss));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Margin');
    expect(res.text).toContain(',64.29');
    expect(res.text).toContain('14000.00');
  });
});
