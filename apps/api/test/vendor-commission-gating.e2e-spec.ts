import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type VendorCommissionEligibility } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-995 (F-116, D-390): the response row, the list filter and the commission totals give every payout the same
// eligibility. One payout is built per case of a covering table (not the full cross: each axis is crossed with the
// others where they interact), and the expected state is written here, apart from the engine.

const TODAY = indiaDay(new Date());
const day = (offset: number) => addDays(TODAY, offset);

type Status = 'DUE' | 'PAID' | 'CANCELLED';
type Invoice =
  | 'ABSENT'
  | 'OPEN'
  | 'PART_PAID'
  | 'PAID_JOINING'
  | 'PAID_SELECTION'
  | 'VOID'
  | 'ARCHIVED_LINE'
  | 'CREDIT_NOTED'
  | 'WRITTEN_OFF'
  | 'PART_CREDITED_PAID'
  | 'PART_WRITTEN_OFF_PAID'
  | 'PART_CREDITED_UNPAID'
  | 'API_CREDITED_PAID';
type Liability = 'NONE' | 'PROPOSED' | 'APPROVED' | 'REJECTED';
type Case = {
  status: Status;
  /** Days from today; the due day. */
  due: number;
  /** Days from today; null = no replacement period. */
  rep: number | null;
  invoice: Invoice;
  liability: Liability;
  /** T-1004 (D-970): days from today the minimum days in seat is met; null = no minimum. */
  seat?: number | null;
  /** T-1004: the agreement does not wait for the client invoice. */
  noClientGate?: boolean;
};

const INVOICES: Invoice[] = [
  'ABSENT',
  'OPEN',
  'PART_PAID',
  'PAID_JOINING',
  'PAID_SELECTION',
  'VOID',
  'ARCHIVED_LINE',
  'CREDIT_NOTED',
  'WRITTEN_OFF',
  'PART_CREDITED_PAID',
  'PART_WRITTEN_OFF_PAID',
  'PART_CREDITED_UNPAID',
  'API_CREDITED_PAID',
];
const LIABILITIES: Liability[] = ['NONE', 'PROPOSED', 'APPROVED', 'REJECTED'];

const CASES: Case[] = [
  // Invoice x liability, with the time already reached.
  ...INVOICES.flatMap((invoice) =>
    LIABILITIES.map<Case>((liability) => ({
      status: 'DUE',
      due: -1,
      rep: null,
      invoice,
      liability,
    })),
  ),
  // Due day x replacement end, with the client paid and no liability: yesterday, today, tomorrow on each.
  ...[-1, 0, 1].flatMap((due) =>
    [null, -1, 0, 1].map<Case>((rep) => ({
      status: 'DUE',
      due,
      rep,
      invoice: 'PAID_JOINING',
      liability: 'NONE',
    })),
  ),
  // Agreement conditions (T-1004): minimum days in seat, and an agreement that does not wait for the client invoice.
  ...[-1, 0, 1].flatMap((seat) =>
    (['PAID_JOINING', 'OPEN'] as const).map<Case>((invoice) => ({
      status: 'DUE',
      due: -1,
      rep: null,
      invoice,
      liability: 'NONE',
      seat,
    })),
  ),
  ...(['ABSENT', 'OPEN', 'VOID'] as const).flatMap((invoice) =>
    (['NONE', 'PROPOSED'] as const).map<Case>((liability) => ({
      status: 'DUE',
      due: -1,
      rep: null,
      invoice,
      liability,
      noClientGate: true,
    })),
  ),
  {
    status: 'DUE',
    due: -1,
    rep: null,
    invoice: 'OPEN',
    liability: 'NONE',
    seat: 1,
    noClientGate: true,
  },
  // The time not reached with everything else bad is still NOT_YET_DUE, not BLOCKED.
  { status: 'DUE', due: 1, rep: 1, invoice: 'OPEN', liability: 'PROPOSED' },
  // Paid and cancelled payouts are settled and cancelled whatever else is true.
  {
    status: 'PAID',
    due: -1,
    rep: null,
    invoice: 'OPEN',
    liability: 'PROPOSED',
  },
  { status: 'PAID', due: 1, rep: 1, invoice: 'ABSENT', liability: 'NONE' },
  {
    status: 'CANCELLED',
    due: -1,
    rep: null,
    invoice: 'PAID_JOINING',
    liability: 'NONE',
  },
  {
    status: 'CANCELLED',
    due: 1,
    rep: 1,
    invoice: 'OPEN',
    liability: 'PROPOSED',
  },
];

/** The state a case must have, written without the engine. */
function expectedOf(c: Case): VendorCommissionEligibility {
  if (c.status === 'PAID') return 'SETTLED';
  if (c.status === 'CANCELLED') return 'CANCELLED';
  if (
    c.due > 0 ||
    (c.rep !== null && c.rep > 0) ||
    (c.seat != null && c.seat > 0)
  ) {
    return 'NOT_YET_DUE';
  }
  const clientPaid =
    c.invoice === 'PAID_JOINING' ||
    c.invoice === 'PAID_SELECTION' ||
    c.invoice === 'PART_CREDITED_PAID' ||
    c.invoice === 'API_CREDITED_PAID' ||
    c.invoice === 'PART_WRITTEN_OFF_PAID';
  return (clientPaid || c.noClientGate === true) && c.liability !== 'PROPOSED'
    ? 'ELIGIBLE'
    : 'BLOCKED';
}

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Row = {
  id: string;
  status: string;
  eligibility: VendorCommissionEligibility;
  outstandingPaise: number;
};

describe('Vendor commission gating (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let cookie: string;
  let clientId: string;
  let requirementId: string;
  let vendorId: string;
  const payoutOf = new Map<string, Case>();

  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

  async function build(c: Case): Promise<string> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: manager.id,
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate('2026-11-03'),
        createdById: boss.id,
      },
      select: { id: true },
    });
    const money =
      c.status === 'PAID'
        ? {
            paidPaise: 5_000_000,
            paidOn: toDbDate(TODAY),
            method: 'CASH' as const,
            tdsPaise: 0,
            paidById: boss.id,
          }
        : c.status === 'CANCELLED'
          ? { cancelledReason: 'Cancelled for the matrix.' }
          : {};
    const payout = await prisma.vendorPayout.create({
      data: {
        vendorId,
        joiningId: joining.id,
        kind: 'FLAT',
        flatPaise: 5_000_000,
        amountPaise: 5_000_000,
        dueOn: toDbDate(day(c.due)),
        replacementEndsOn: c.rep === null ? null : toDbDate(day(c.rep)),
        seatEligibleOn: c.seat == null ? null : toDbDate(day(c.seat)),
        needsClientPaid: c.noClientGate !== true,
        status: c.status,
        ...money,
      },
      select: { id: true },
    });
    await addInvoice(c.invoice, joining.id, submission.id);
    if (c.liability !== 'NONE') {
      const decided = c.liability !== 'PROPOSED';
      await prisma.vendorPayoutLiability.create({
        data: {
          payoutId: payout.id,
          reason: 'DROPOUT',
          rule: 'PRO_RATA',
          droppedOn: toDbDate('2026-11-04'),
          daysServed: 1,
          periodDays: 90,
          amountPaise: 1_000_000,
          status: c.liability as 'PROPOSED' | 'APPROVED' | 'REJECTED',
          recordedById: boss.id,
          ...(decided ? { decidedById: boss.id, decidedAt: new Date() } : {}),
          ...(c.liability === 'REJECTED' ? { decisionNote: 'Waived.' } : {}),
          // An approval is split on the ledger (reduced + claw-back = the amount).
          ...(c.liability === 'APPROVED'
            ? { reducedPaise: 1_000_000, clawbackPaise: 0 }
            : {}),
        },
        select: { id: true },
      });
    }
    return payout.id;
  }

  async function addInvoice(
    kind: Invoice,
    joiningId: string,
    submissionId: string,
  ) {
    if (kind === 'ABSENT') return;
    const make = async (paid: boolean, onSelection = false) => {
      const id = await invoiceJoining(prisma, {
        clientId,
        joiningId: onSelection ? null : joiningId,
        ...(onSelection ? { submissionId } : {}),
        createdById: boss.id,
        paid,
      });
      invoiceIds.push(id);
      return id;
    };
    switch (kind) {
      case 'OPEN':
        await make(false);
        return;
      case 'PART_PAID': {
        const id = await make(false);
        await prisma.invoice.update({
          where: { id },
          data: { settledPaise: 500_000 },
        });
        return;
      }
      case 'PAID_JOINING':
        await make(true);
        return;
      case 'PAID_SELECTION':
        await make(true, true);
        return;
      case 'VOID': {
        const id = await make(true);
        await prisma.invoice.update({
          where: { id },
          data: { status: 'VOID' },
        });
        return;
      }
      case 'ARCHIVED_LINE': {
        const id = await make(true);
        await prisma.invoiceLine.updateMany({
          where: { invoiceId: id },
          data: { archivedAt: new Date() },
        });
        return;
      }
      case 'CREDIT_NOTED': {
        // A credit note raises settledPaise with no cash, so the invoice reads as settled.
        const id = await make(true);
        await prisma.invoice.update({
          where: { id },
          data: { offsetPaise: 1_180_000 },
        });
        await prisma.invoiceNote.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            ...invoiceNumbering(TODAY),
            invoiceId: id,
            kind: 'CREDIT',
            reason: 'CORRECTION',
            noteDate: toDbDate(TODAY),
            description: 'Credited in full.',
            subtotalPaise: 1_000_000,
            gstRatePercent: 18,
            cgstPaise: 90_000,
            sgstPaise: 90_000,
            igstPaise: 0,
            totalPaise: 1_180_000,
            createdById: boss.id,
          },
          select: { id: true },
        });
        return;
      }
      case 'PART_CREDITED_PAID': {
        // Credited 200000, the client then paid the other 980000 in cash: settled equals the total.
        const id = await make(true);
        await prisma.invoice.update({
          where: { id },
          data: { offsetPaise: 200_000 },
        });
        await prisma.invoiceNote.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            ...invoiceNumbering(TODAY),
            invoiceId: id,
            kind: 'CREDIT',
            reason: 'CORRECTION',
            noteDate: toDbDate(TODAY),
            description: 'Credited in part.',
            subtotalPaise: 200_000,
            gstRatePercent: 0,
            cgstPaise: 0,
            sgstPaise: 0,
            igstPaise: 0,
            totalPaise: 200_000,
            createdById: boss.id,
          },
          select: { id: true },
        });
        return;
      }
      case 'API_CREDITED_PAID': {
        // The credit goes through the API (so offsetPaise is what the service writes), then the client pays the rest in cash.
        const id = await make(false);
        const res = await request(app.getHttpServer())
          .post('/api/v1/invoice-notes')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'e2e')
          .send({
            invoiceId: id,
            kind: 'CREDIT',
            reason: 'CORRECTION',
            amountPaise: 200_000,
            description: 'Credited through the API.',
          });
        expect(res.status).toBe(201);
        await prisma.invoice.update({
          where: { id },
          data: { settledPaise: 1_180_000 },
        });
        return;
      }
      case 'PART_CREDITED_UNPAID': {
        // Credited 200000, nothing else received: settled 200000 of 1180000.
        const id = await make(false);
        await prisma.invoice.update({
          where: { id },
          data: { settledPaise: 200_000, offsetPaise: 200_000 },
        });
        return;
      }
      case 'PART_WRITTEN_OFF_PAID': {
        const id = await make(true);
        await prisma.invoice.update({
          where: { id },
          data: { offsetPaise: 300_000 },
        });
        await prisma.invoiceWriteOff.create({
          data: {
            invoiceId: id,
            amountPaise: 300_000,
            reason: 'Short pay accepted.',
            status: 'APPROVED',
            requestedById: boss.id,
            decidedById: boss.id,
            decidedAt: new Date(),
          },
          select: { id: true },
        });
        return;
      }
      case 'WRITTEN_OFF': {
        // An approved write-off also raises settledPaise with no cash.
        const id = await make(true);
        await prisma.invoice.update({
          where: { id },
          data: { offsetPaise: 1_180_000 },
        });
        await prisma.invoiceWriteOff.create({
          data: {
            invoiceId: id,
            amountPaise: 1_180_000,
            reason: 'Client closed.',
            status: 'APPROVED',
            requestedById: boss.id,
            decidedById: boss.id,
            decidedAt: new Date(),
          },
          select: { id: true },
        });
        return;
      }
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    cookie = await sessionFor(boss);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: { clientId, title: `Telecaller ${run}`, createdById: manager.id },
        select: { id: true },
      })
    ).id;
    vendorId = (
      await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} agency`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: manager.id,
          createdById: boss.id,
          payoutKind: 'FLAT',
          payoutFlatPaise: 5_000_000,
          payoutDays: 0,
          replacementDays: 90,
        },
        select: { id: true },
      })
    ).id;
    for (const c of CASES) payoutOf.set(await build(c), c);
  }, 120_000);

  afterAll(async () => {
    await deleteInvoices(prisma, invoiceIds);
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const where = { payout: { vendorId } };
    await prisma.vendorPayoutLiability.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({ where: { vendorId } });
    await prisma.joining.deleteMany({
      where: { id: { in: joinings.map((j) => j.id) } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: vendorId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const list = async (query = '') =>
    (
      await get(
        `/vendor-payouts?vendorId=${vendorId}&pageSize=100${query}`,
      ).expect(200)
    ).body;

  it('has built every case on one page', async () => {
    expect(CASES.length).toBeLessThanOrEqual(100);
    expect((await list()).total).toBe(CASES.length);
  });

  it('gives each payout the state the table says, in the row', async () => {
    const body = await list();
    for (const row of body.items as Row[]) {
      const c = payoutOf.get(row.id)!;
      expect({ case: c, state: row.eligibility }).toEqual({
        case: c,
        state: expectedOf(c),
      });
    }
  });

  it('puts each payout in the list filter of its own state and no other', async () => {
    const states: VendorCommissionEligibility[] = [
      'ELIGIBLE',
      'NOT_YET_DUE',
      'BLOCKED',
      'SETTLED',
      'CANCELLED',
    ];
    for (const state of states) {
      const body = await list(`&eligibility=${state}`);
      const got = (body.items as Row[]).map((r) => r.id).sort();
      const want = [...payoutOf]
        .filter(([, c]) => expectedOf(c) === state)
        .map(([id]) => id)
        .sort();
      expect(got).toEqual(want);
    }
  });

  it('counts and sums the commission totals from the same payouts', async () => {
    const body = await list();
    const rows = body.items as Row[];
    const of = (state: VendorCommissionEligibility) =>
      rows.filter(
        (r) => r.status === 'DUE' && expectedOf(payoutOf.get(r.id)!) === state,
      );
    const sum = (rs: Row[]) => rs.reduce((n, r) => n + r.outstandingPaise, 0);
    expect(body.commission).toEqual({
      eligibleCount: of('ELIGIBLE').length,
      eligiblePaise: sum(of('ELIGIBLE')),
      upcomingCount: of('NOT_YET_DUE').length,
      upcomingPaise: sum(of('NOT_YET_DUE')),
      blockedCount: of('BLOCKED').length,
      blockedPaise: sum(of('BLOCKED')),
    });
    expect(body.commission.eligibleCount).toBeGreaterThan(0);
    expect(body.commission.blockedCount).toBeGreaterThan(0);
    expect(body.commission.upcomingCount).toBeGreaterThan(0);
  });

  it('shows the approval state ELIGIBLE for exactly the eligible, unapproved, unheld payouts', async () => {
    const body = await list('&approval=ELIGIBLE');
    const got = (body.items as Row[]).map((r) => r.id).sort();
    const want = [...payoutOf]
      .filter(([, c]) => expectedOf(c) === 'ELIGIBLE')
      .map(([id]) => id)
      .sort();
    expect(got).toEqual(want);
  });
});
