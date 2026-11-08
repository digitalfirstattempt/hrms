import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { invoiceNumbering, noteNumbering } from './invoice-fixture.js';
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
 * Placement profitability (T-964, F-102, D-273 to D-275). Every client carries this run's id in its
 * name and every request searches for it, so the numbers are exact in the shared database.
 */
describe('Placement profitability report (e2e, T-964)', () => {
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
    kind = 'PLACEMENT_PROFITABILITY',
  ) {
    return request(app.getHttpServer())
      .get(`/api/v1/reports/${kind}`)
      .query({ q: run, from: addDays(today, -30), to: today, ...extra })
      .set('Cookie', await sessionFor(user));
  }

  const rowsOf = (body: ReportResponse) =>
    Object.fromEntries(
      body.items.map((row) => {
        const cells: Cells = Object.fromEntries(
          body.columns.map((c, i) => [c.key, row.cells[i]]),
        );
        return [String(cells.candidate).split(' ')[2], cells];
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

  /** A credit or debit note on the invoice (T-9858, D-960); the amount is taxable value, no GST. */
  async function note(
    invoiceId: string,
    kind: 'CREDIT' | 'DEBIT',
    subtotalPaise: number,
  ) {
    await prisma.invoiceNote.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...noteNumbering(kind, today),
        invoiceId,
        kind,
        reason: 'CORRECTION',
        noteDate: toDbDate(today),
        description: 'Deepa',
        subtotalPaise,
        gstRatePercent: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: subtotalPaise,
        createdById: c.accounts.id,
      },
    });
  }

  /** A placement (candidate, submission, optional joining) at the client. */
  async function placement(clientId: string, label: string, joined = true) {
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
        stage: joined ? 'JOINED' : 'SELECTED',
      },
      select: { id: true },
    });
    const joining = joined
      ? await prisma.joining.create({
          data: {
            submissionId: submission.id,
            joiningDate: toDbDate(today),
            createdById: c.manager.id,
          },
          select: { id: true },
        })
      : null;
    return { submissionId: submission.id, joiningId: joining?.id ?? null };
  }
  type Placed = Awaited<ReturnType<typeof placement>>;

  async function payout(
    p: Placed,
    amountPaise: number,
    status: 'DUE' | 'CANCELLED',
    dueOn = today,
  ) {
    await prisma.vendorPayout.create({
      data: {
        vendorId,
        joiningId: p.joiningId as string,
        kind: 'FLAT',
        flatPaise: amountPaise,
        amountPaise,
        dueOn: toDbDate(dueOn),
        status,
        ...(status === 'CANCELLED' ? { cancelledReason: 'Deepa left.' } : {}),
      },
    });
  }

  /** An invoice whose lines are the given fees on the given placements (subtotal = the sum, GST 18%). */
  async function billed(
    clientId: string,
    lines: [Placed, number][],
    date = today,
    archived = false,
  ) {
    const subtotal = lines.reduce((sum, [, fee]) => sum + fee, 0);
    const gst = Math.round(subtotal * 0.18);
    const id = await invoice(clientId, subtotal + gst, { date });
    for (const [p, fee] of lines) {
      await prisma.invoiceLine.create({
        data: {
          invoiceId: id,
          ...(p.joiningId
            ? { joiningId: p.joiningId, joiningDate: toDbDate(today) }
            : { submissionId: p.submissionId, selectedOn: toDbDate(today) }),
          candidateName: 'Deepa',
          requirementTitle: 'Deepa',
          feePaise: fee,
          ...(archived ? { archivedAt: new Date() } : {}),
        },
      });
    }
    return id;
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
    const gamma = await client('Gamma', otherManager.id);
    const a1 = await placement(alpha, 'a1');
    const a2 = await placement(alpha, 'a2');
    const a3 = await placement(alpha, 'a3');
    const a4 = await placement(alpha, 'a4'); // payout only: a loss
    const a5 = await placement(alpha, 'a5', false); // billed on selection, no joining
    const a6 = await placement(alpha, 'a6');
    const a7 = await placement(alpha, 'a7'); // billed a year ago
    const g1 = await placement(gamma, 'g1');
    // First invoice: 600_000 + 400_000, a tenth written off at face (118_000 of 1_180_000 = 100_000 before GST).
    const first = await billed(alpha, [
      [a1, 600_000],
      [a2, 400_000],
    ]);
    await writeOff(first, 118_000, 'APPROVED');
    await writeOff(first, 50_000, 'PENDING');
    // A credit note of 50_000 splits 30_000 / 20_000 by fee; a debit note changes nothing (D-287).
    await note(first, 'CREDIT', 50_000);
    await note(first, 'DEBIT', 70_000);
    // Second invoice: three odd lines, so the write-off share does not divide evenly.
    const second = await billed(alpha, [
      [a3, 166_667],
      [a5, 166_667],
      [a6, 166_666],
    ]);
    await writeOff(second, 100_000, 'APPROVED');
    // 100_000 over 166_667 / 166_667 / 166_666 by running total: 33_333 / 33_333 / 33_334.
    await note(second, 'CREDIT', 100_000);
    // A void invoice (its line archived, as voiding does) and an old one are left out.
    const voided = await billed(alpha, [[a2, 90_000]], today, true);
    await prisma.invoice.update({
      where: { id: voided },
      data: { status: 'VOID' },
    });
    await billed(alpha, [[a7, 80_000]], lastYear);
    await payout(a1, 300_000, 'DUE');
    await payout(a2, 200_000, 'DUE');
    await payout(a2, 999_999, 'CANCELLED');
    await payout(a4, 70_000, 'DUE');
    await payout(a3, 10_000, 'DUE', lastYear);
    await billed(gamma, [[g1, 100_000]]);
  });

  afterAll(async () => {
    await prisma.invoiceNote.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoiceWriteOff.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoiceLine.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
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

  it('works out revenue, payout, profit and margin per placement', async () => {
    const res = await report(c.boss);
    expect(res.status).toBe(200);
    const body = res.body as ReportResponse;
    expect(body.title).toBe('Placement profitability');
    expect(body.total).toBe(7);
    const rows = rowsOf(body);
    // First invoice's write-off before GST is 100_000: split 60_000 / 40_000 by fee.
    expect(rows.a2).toMatchObject({
      invoiced: 400_000,
      writtenOff: 40_000,
      credited: 20_000,
      revenue: 340_000,
      payout: 200_000,
      profit: 140_000,
      margin: 4118,
    });
    expect(rows.a4).toMatchObject({
      invoiced: 0,
      revenue: 0,
      payout: 70_000,
      profit: -70_000,
      margin: null,
    });
    // Billed on selection, no joining, so no payout.
    expect(rows.a5).toMatchObject({ invoiced: 166_667, payout: 0 });
    expect(rows.g1).toMatchObject({ revenue: 100_000, margin: 10_000 });
  });

  it('adds up to the client row, to the paisa', async () => {
    const placements = (await report(c.boss, { q: `${run} Alpha` }))
      .body as ReportResponse;
    const clients = (
      await report(c.boss, { q: `${run} Alpha` }, 'CLIENT_PROFITABILITY')
    ).body as ReportResponse;
    expect(placements.total).toBe(6);
    const key = (r: ReportResponse) => totalsOf(r);
    const clientRow = clients.items[0]!;
    const clientCells = Object.fromEntries(
      clients.columns.map((col, i) => [col.key, clientRow.cells[i]]),
    );
    const sum = (field: string) =>
      placements.items.reduce((acc, row) => {
        const i = placements.columns.findIndex((col) => col.key === field);
        return acc + (row.cells[i] as number);
      }, 0);
    expect(sum('invoiced')).toBe(clientCells.invoiced);
    expect(sum('writtenOff')).toBe(clientCells.writtenOff);
    expect(sum('credited')).toBe(clientCells.credited);
    expect(clientCells.credited).toBe(150_000);
    expect(sum('revenue')).toBe(clientCells.revenue);
    expect(sum('payout')).toBe(clientCells.payouts);
    expect(sum('profit')).toBe(clientCells.profit);
    expect(key(placements)).toMatchObject({
      revenue: clientCells.revenue,
      payout: clientCells.payouts,
      profit: clientCells.profit,
    });
    // 100_000 x 590_000... the second invoice's write-off: 100_000 of 590_000 is 84_745 before GST.
    expect(clientCells.writtenOff).toBe(100_000 + 84_745);
  });

  it('gives a Manager their own clients and Accounts every client; a TL and a Recruiter get 403', async () => {
    const manager = (await report(c.manager)).body as ReportResponse;
    expect(Object.keys(rowsOf(manager)).sort()).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
      'a6',
    ]);
    const other = (await report(c.otherManager)).body as ReportResponse;
    expect(Object.keys(rowsOf(other))).toEqual(['g1']);
    const accounts = (await report(c.accounts)).body as ReportResponse;
    expect(accounts.total).toBe(7);
    expect((await report(c.tl)).status).toBe(403);
    expect((await report(c.recruiter)).status).toBe(403);
  });

  it('pages on the server, searches by candidate and narrows by the window', async () => {
    const page = (await report(c.boss, { pageSize: 4, page: 2 }))
      .body as ReportResponse;
    expect(page.items).toHaveLength(3);
    expect(page.total).toBe(7);
    const one = (await report(c.boss, { q: `${run} a3` }))
      .body as ReportResponse;
    expect(Object.keys(rowsOf(one))).toEqual(['a3']);
    expect(totalsOf(one)).toMatchObject({ invoiced: 166_667, payout: 0 });
    const old = (
      await report(c.boss, {
        from: addDays(lastYear, -1),
        to: addDays(lastYear, 1),
      })
    ).body as ReportResponse;
    expect(rowsOf(old).a7).toMatchObject({ revenue: 80_000, payout: 0 });
    expect(rowsOf(old).a3).toMatchObject({ revenue: 0, payout: 10_000 });
  });

  it('exports a CSV with the margin as a percent', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/reports/PLACEMENT_PROFITABILITY/export')
      .query({ q: `${run} g1`, from: addDays(today, -30), to: today })
      .set('Cookie', await sessionFor(c.boss));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Margin');
    expect(res.text).toContain(',100.00');
  });
});
