import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  payAfterApproval,
  createDeepa,
  sessionFor,
  userIds,
  deleteHelperInvoices,
  deleteOwnAgency,
  useOwnAgency,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type PayoutBody = {
  id: string;
  status: string;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  dueOn?: string;
  eligibility: string;
  blockedBy: string[];
  approval: string;
  replacementEndsOn: string | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-849 (F-116, D-297 to D-299) and T-995 (D-390 to D-392): commission eligibility on vendor payouts.
const TODAY = indiaDay(new Date());

describe('Vendor commission engine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};
  let agencyId: string;
  let clientId: string;
  let requirementId: string;
  let vendorId: string;
  let laterVendorId: string;
  let guardedVendorId: string;

  /** A ₹50,000 flat payout (5,000,000 paise) raised by moving a vendor's candidate to Joined. */
  async function payout(
    forVendor: string = vendorId,
    ctc?: number,
    clientPaid = true,
  ): Promise<PayoutBody> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId: forVendor,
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
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: '2026-11-03',
      ...(ctc === undefined ? {} : { annualCtcPaise: ctc }),
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const found = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId: submission.id } },
      select: { id: true, joiningId: true },
    });
    // The client's invoice for the placement: paid unless the case is about it not being (T-995, D-390).
    invoiceIds.push(
      await invoiceJoining(prisma, {
        clientId,
        joiningId: found.joiningId,
        createdById: boss.id,
        paid: clientPaid,
        agencyId,
      }),
    );
    const read = await get(
      c.boss,
      `/vendor-payouts?vendorId=${forVendor}&pageSize=100`,
    );
    return (read.body.items as PayoutBody[]).find((p) => p.id === found.id)!;
  }

  // A payout is paid only once approved (T-850): the helper approves it first.
  const pay = (cookie: string, id: string, body: object = {}) =>
    payAfterApproval(prisma, boss.id, (c, i, b) =>
      post(c, `/vendor-payouts/${i}/pay`, {
        paidOn: TODAY,
        method: 'BANK_TRANSFER',
        ...b,
      }),
    )(cookie, id, body);

  const readFrom = async (vendor: string, id: string): Promise<PayoutBody> =>
    (
      (await get(c.boss, `/vendor-payouts?vendorId=${vendor}&pageSize=100`))
        .body.items as PayoutBody[]
    ).find((p) => p.id === id)!;

  const reread = async (id: string): Promise<PayoutBody> =>
    (
      (await get(c.boss, `/vendor-payouts?vendorId=${vendorId}&pageSize=100`))
        .body.items as PayoutBody[]
    ).find((p) => p.id === id)!;

  /** The payout's money columns equal its live payments and adjustments. */
  async function expectConsistent(id: string) {
    const row = await prisma.vendorPayout.findUniqueOrThrow({ where: { id } });
    const paid = await prisma.vendorPayoutPayment.aggregate({
      where: { payoutId: id, reversedAt: null },
      _sum: { amountPaise: true },
    });
    const adj = await prisma.vendorPayoutAdjustment.aggregate({
      where: { payoutId: id },
      _sum: { amountPaise: true },
    });
    expect(row.paidPaise).toBe(paid._sum.amountPaise ?? 0);
    expect(row.adjustmentPaise).toBe(adj._sum.amountPaise ?? 0);
    expect(row.paidPaise).toBeLessThanOrEqual(
      row.amountPaise + row.adjustmentPaise,
    );
    expect(row.status === 'PAID').toBe(
      row.paidPaise > 0 &&
        row.paidPaise === row.amountPaise + row.adjustmentPaise,
    );
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2121): an approval tells every active Owner and Accounts person of the agency (D-2223), and in
    // the shared agency that reached people another file was deleting, a foreign-key 409 on the approval.
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
    vendorId = (
      await prisma.vendor.create({
        data: {
          agencyId,
          name: `Deepa ${run} agency`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: manager.id,
          createdById: boss.id,
          payoutKind: 'FLAT',
          payoutFlatPaise: 5_000_000,
          payoutDays: 0,
        },
        select: { id: true },
      })
    ).id;
    vendorIds.push(vendorId);
    laterVendorId = (
      await prisma.vendor.create({
        data: {
          agencyId,
          name: `Deepa ${run} later agency`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: manager.id,
          createdById: boss.id,
          payoutKind: 'PERCENT_OF_CTC',
          payoutBasisPoints: 833,
          payoutDays: 30,
          replacementDays: 90,
        },
        select: { id: true },
      })
    ).id;
    vendorIds.push(laterVendorId);
    guardedVendorId = (
      await prisma.vendor.create({
        data: {
          agencyId,
          name: `Deepa ${run} guarded agency`,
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
    vendorIds.push(guardedVendorId);
  });

  afterAll(async () => {
    await deleteInvoices(prisma, invoiceIds);
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutLiability.deleteMany({ where });
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutAdjustment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('a payout whose due day has come is eligible, and the filter and totals agree', async () => {
    const p = await payout();
    expect(p.eligibility).toBe('ELIGIBLE');
    expect(p.replacementEndsOn).toBeNull();
    const list = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=ELIGIBLE`,
    ).expect(200);
    expect(list.body.items.map((i: PayoutBody) => i.id)).toContain(p.id);
    expect(list.body.commission).toMatchObject({
      eligibleCount: list.body.total,
      eligiblePaise: list.body.totals.duePaise,
      upcomingCount: 0,
      upcomingPaise: 0,
      blockedCount: 0,
      blockedPaise: 0,
    });
    const other = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=NOT_YET_DUE`,
    ).expect(200);
    expect(other.body.total).toBe(0);
  });

  it('a payout before its due day is not yet due and shows the replacement end', async () => {
    const p = await payout(laterVendorId, 60_000_000);
    // 8.33% of 60,000,000 paise; due 30 days after joining on 2026-11-03.
    expect(p).toMatchObject({
      amountPaise: 4_998_000,
      dueOn: '2026-12-03',
      eligibility: 'NOT_YET_DUE',
      replacementEndsOn: '2027-02-01',
    });
    const list = await get(
      c.boss,
      `/vendor-payouts?vendorId=${laterVendorId}`,
    ).expect(200);
    expect(list.body.commission).toMatchObject({
      eligibleCount: 0,
      upcomingCount: 1,
      upcomingPaise: 4_998_000,
    });
  });

  it('settled once paid; a part payment stays eligible', async () => {
    const p = await payout();
    await pay(c.accounts, p.id, { amountPaise: 1_000_000 }).expect(200);
    expect((await reread(p.id)).eligibility).toBe('ELIGIBLE');
    await pay(c.accounts, p.id).expect(200);
    expect((await reread(p.id)).eligibility).toBe('SETTLED');
    const settled = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=SETTLED`,
    ).expect(200);
    expect(settled.body.items.map((i: PayoutBody) => i.id)).toContain(p.id);
  });

  it('a negative adjustment on a part-paid payout stays eligible; a reversed payment keeps the due day rule', async () => {
    const p = await payout();
    await pay(c.accounts, p.id, { amountPaise: 1_000_000 }).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -500_000,
      reason: 'Short placement.',
    }).expect(200);
    const adjusted = await reread(p.id);
    expect(adjusted).toMatchObject({
      eligibility: 'ELIGIBLE',
      outstandingPaise: 3_500_000,
    });
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Wrong account.',
    }).expect(200);
    const back = await reread(p.id);
    expect(back).toMatchObject({ status: 'DUE', paidPaise: 0 });
    // dueOn is the joining day (2026-11-03) with 0 payout days: on or before today.
    expect(back.eligibility).toBe('ELIGIBLE');
  });

  const listOf = async (vendor: string, query = '') =>
    (
      await get(
        c.boss,
        `/vendor-payouts?vendorId=${vendor}&pageSize=100${query}`,
      ).expect(200)
    ).body;

  it('a payout whose client has not paid is blocked, not eligible, until the invoice is paid in full', async () => {
    const p = await payout(vendorId, undefined, false);
    expect(p).toMatchObject({
      eligibility: 'BLOCKED',
      blockedBy: ['CLIENT_NOT_PAID'],
    });
    const blocked = await listOf(vendorId, '&eligibility=BLOCKED');
    expect(blocked.items.map((i: PayoutBody) => i.id)).toContain(p.id);
    expect(blocked.commission.blockedCount).toBe(blocked.total);
    expect(blocked.commission.blockedPaise).toBe(blocked.totals.duePaise);
    const eligible = await listOf(vendorId, '&eligibility=ELIGIBLE');
    expect(eligible.items.map((i: PayoutBody) => i.id)).not.toContain(p.id);
    // The approval state follows: still pending.
    expect((await reread(p.id)).approval).toBe('PENDING');
    // Part paid is not enough; paid in full is.
    const line = await prisma.invoiceLine.findFirstOrThrow({
      where: { joining: { vendorPayouts: { some: { id: p.id } } } },
      select: { invoiceId: true },
    });
    await prisma.invoice.update({
      where: { id: line.invoiceId },
      data: { settledPaise: 500_000 },
    });
    expect((await reread(p.id)).eligibility).toBe('BLOCKED');
    await prisma.invoice.update({
      where: { id: line.invoiceId },
      data: { settledPaise: 1_180_000 },
    });
    expect(await reread(p.id)).toMatchObject({
      eligibility: 'ELIGIBLE',
      blockedBy: [],
      approval: 'ELIGIBLE',
    });
  });

  it('a voided client invoice does not count as paid', async () => {
    const p = await payout();
    expect(p.eligibility).toBe('ELIGIBLE');
    const line = await prisma.invoiceLine.findFirstOrThrow({
      where: { joining: { vendorPayouts: { some: { id: p.id } } } },
      select: { invoiceId: true },
    });
    await prisma.invoice.update({
      where: { id: line.invoiceId },
      data: { status: 'VOID' },
    });
    expect((await reread(p.id)).eligibility).toBe('BLOCKED');
  });

  it('a payout waits for the end of its replacement period, then a proposed liability blocks it until decided', async () => {
    const p = await payout(guardedVendorId);
    // Due on the joining day, but the 90-day period runs to 2027-02-01.
    expect(p).toMatchObject({
      dueOn: '2026-11-03',
      replacementEndsOn: '2027-02-01',
      eligibility: 'NOT_YET_DUE',
    });
    const made = await post(c.accounts, `/vendor-payouts/${p.id}/liabilities`, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
      note: 'Left after a day.',
    }).expect(201);
    // Time passes: the period ended yesterday.
    await prisma.vendorPayout.update({
      where: { id: p.id },
      data: {
        replacementEndsOn: new Date(`${addDays(TODAY, -1)}T00:00:00.000Z`),
      },
    });
    expect(await readFrom(guardedVendorId, p.id)).toMatchObject({
      eligibility: 'BLOCKED',
      blockedBy: ['LIABILITY_OPEN'],
    });
    await post(
      c.manager,
      `/vendor-payouts/liabilities/${made.body.id}/reject`,
      {
        note: 'Agreed to waive it.',
      },
    ).expect(200);
    expect(await readFrom(guardedVendorId, p.id)).toMatchObject({
      eligibility: 'ELIGIBLE',
      blockedBy: [],
    });
  });

  it('the row, the list filter and the totals give every payout the same answer', async () => {
    // A spread of states across the vendors this file made (payouts of the cases above).
    await payout(guardedVendorId);
    await payout(laterVendorId, 60_000_000, false);
    await payout(vendorId, undefined, false);
    for (const vendor of [vendorId, laterVendorId, guardedVendorId]) {
      const all = await listOf(vendor);
      for (const state of ['ELIGIBLE', 'NOT_YET_DUE', 'BLOCKED'] as const) {
        const filtered = await listOf(vendor, `&eligibility=${state}`);
        const fromRows = (all.items as PayoutBody[])
          .filter((i) => i.status === 'DUE' && i.eligibility === state)
          .map((i) => i.id)
          .sort();
        expect(
          (filtered.items as PayoutBody[]).map((i) => i.id).sort(),
        ).toEqual(fromRows);
        const key = {
          ELIGIBLE: 'eligible',
          NOT_YET_DUE: 'upcoming',
          BLOCKED: 'blocked',
        }[state];
        expect(all.commission[`${key}Count`]).toBe(fromRows.length);
        const owed = (all.items as PayoutBody[])
          .filter((i) => i.status === 'DUE' && i.eligibility === state)
          .reduce((sum, i) => sum + i.outstandingPaise, 0);
        expect(all.commission[`${key}Paise`]).toBe(owed);
      }
      // The approval state's ELIGIBLE is the same set, less approved and held ones.
      const pendingOrEligible = (all.items as PayoutBody[]).filter(
        (i) => i.status === 'DUE',
      );
      const approvalEligible = await listOf(vendor, '&approval=ELIGIBLE');
      expect(
        (approvalEligible.items as PayoutBody[]).map((i) => i.id).sort(),
      ).toEqual(
        pendingOrEligible
          .filter((i) => i.eligibility === 'ELIGIBLE')
          .map((i) => i.id)
          .sort(),
      );
    }
  });

  const payRaw = (id: string) =>
    post(c.accounts, `/vendor-payouts/${id}/pay`, {
      paidOn: TODAY,
      method: 'BANK_TRANSFER',
    });

  it('refuses to approve a payout that is not eligible, naming why (T-995, D-391)', async () => {
    const early = await payout(laterVendorId, 60_000_000);
    const tooEarly = await post(
      c.manager,
      `/vendor-payouts/${early.id}/approve`,
    );
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.message).toContain(
      "can't be approved yet: its due day or replacement period has not ended",
    );
    const unpaid = await payout(vendorId, undefined, false);
    const blocked = await post(
      c.manager,
      `/vendor-payouts/${unpaid.id}/approve`,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toContain(
      "can't be approved yet: client invoice not paid in full",
    );
    expect((await reread(unpaid.id)).approval).toBe('PENDING');
  });

  it('refuses to pay an approved payout once a liability is proposed on it', async () => {
    const p = await payout(guardedVendorId);
    await prisma.vendorPayout.update({
      where: { id: p.id },
      data: {
        replacementEndsOn: new Date(`${addDays(TODAY, -1)}T00:00:00.000Z`),
      },
    });
    await post(c.manager, `/vendor-payouts/${p.id}/approve`).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/liabilities`, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
    }).expect(201);
    const refused = await payRaw(p.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain(
      "can't be paid yet: replacement liability awaiting a decision",
    );
    expect(await readFrom(guardedVendorId, p.id)).toMatchObject({
      status: 'DUE',
      paidPaise: 0,
    });
  });

  it('refuses to pay an approved payout once the client invoice is voided', async () => {
    const p = await payout();
    await post(c.manager, `/vendor-payouts/${p.id}/approve`).expect(200);
    const line = await prisma.invoiceLine.findFirstOrThrow({
      where: { joining: { vendorPayouts: { some: { id: p.id } } } },
      select: { invoiceId: true },
    });
    await prisma.invoice.update({
      where: { id: line.invoiceId },
      data: { status: 'VOID' },
    });
    const refused = await payRaw(p.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain(
      "can't be paid yet: client invoice not paid in full",
    );
  });

  it('Accounts reads, a Manager reads only own vendors, others are refused or empty', async () => {
    const own = await get(
      c.accounts,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=ELIGIBLE`,
    ).expect(200);
    expect(own.body.total).toBeGreaterThan(0);
    const mine = await get(
      c.manager,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=ELIGIBLE`,
    ).expect(200);
    expect(mine.body.total).toBe(own.body.total);
    const outside = await get(
      c.other,
      `/vendor-payouts?vendorId=${vendorId}&eligibility=ELIGIBLE`,
    ).expect(200);
    expect(outside.body.total).toBe(0);
    expect(outside.body.commission.eligibleCount).toBe(0);
    await get(c.tl, `/vendor-payouts?eligibility=ELIGIBLE`).expect(403);
    await get(c.boss, `/vendor-payouts?eligibility=SOON`).expect(400);
  });
});
