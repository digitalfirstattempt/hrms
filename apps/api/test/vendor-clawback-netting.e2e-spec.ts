import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { formatRupees } from './../src/payments/rupees.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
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
  liability: { id: string; status: string; clawbackOpenPaise: number } | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-1080 (F-118, D-932): net an open claw-back into a due payout.
const TODAY = indiaDay(new Date());

describe('Vendor claw-back netting (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];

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
  let clientId: string;
  let requirementId: string;
  let vendorId: string;

  /** A ₹50,000 flat payout (5,000,000 paise) raised by moving a vendor's candidate to Joined. */
  async function payout(): Promise<PayoutBody> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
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
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: '2026-11-03',
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const found = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId: submission.id } },
      select: { id: true },
    });
    const read = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&pageSize=100`,
    );
    return (read.body.items as PayoutBody[]).find((p) => p.id === found.id)!;
  }

  // A payout is paid only once approved (T-850): the helper approves it first.
  // Commission is payable only after the replacement period (T-995, D-390), so a payment inside it, which these cases
  // need to put a claw-back behind, first lifts the stored end (as a payout paid before the gate existed would have).
  const pay = (cookie: string, id: string, body: object = {}) => {
    const paid = payAfterApproval(prisma, boss.id, (c, i, b) =>
      post(c, `/vendor-payouts/${i}/pay`, {
        paidOn: TODAY,
        method: 'BANK_TRANSFER',
        ...b,
      }),
    );
    // The stored end is put back after the payment: the liability window reads it (T-1211).
    const lifted = (async () => {
      const before = await prisma.vendorPayout.findUniqueOrThrow({
        where: { id },
        select: { replacementEndsOn: true },
      });
      await prisma.vendorPayout.update({
        where: { id },
        data: { replacementEndsOn: null },
      });
      try {
        return await paid(cookie, id, body);
      } finally {
        await prisma.vendorPayout.update({
          where: { id },
          data: { replacementEndsOn: before.replacementEndsOn },
        });
      }
    })();
    return Object.assign(lifted, {
      expect: async (status: number) => {
        const res = await lifted;
        if (res.status !== status) {
          throw new Error(`expected ${status}, got ${res.status}`);
        }
        return res;
      },
    });
  };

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
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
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
          replacementDays: 90,
        },
        select: { id: true },
      })
    ).id;
    vendorIds.push(vendorId);
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutLiabilityOffset.deleteMany({
      where: { liability: where },
    });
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

  const record = (cookie: string, id: string, body: object) =>
    post(cookie, `/vendor-payouts/${id}/liabilities`, body);

  const net = (cookie: string, id: string, payoutId: string) =>
    post(cookie, `/vendor-payouts/liabilities/${id}/net`, { payoutId });

  /** A paid payout with an approved claw-back of 4,888,889 paise. */
  async function openClawback() {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    const id = made.body.id as string;
    await post(c.boss, `/vendor-payouts/liabilities/${id}/approve`).expect(200);
    return { p, id };
  }

  it('nets the claw-back into the next due payout once, through an adjustment', async () => {
    const { p, id } = await openClawback();
    const next = await payout();
    // Role: Manager and TL are refused.
    expect((await net(c.manager, id, next.id)).status).toBe(403);
    expect((await net(c.tl, id, next.id)).status).toBe(403);
    // Not the payout it arose on.
    expect((await net(c.accounts, id, p.id)).status).toBe(400);

    const done = await net(c.accounts, id, next.id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const nextRow = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: next.id },
      select: { code: true },
    });
    expect(done.body).toMatchObject({
      recoveredBy: { id: accounts.id },
    });
    expect(done.body.recoveredAt).not.toBeNull();
    expect(done.body).toMatchObject({
      remainingPaise: 0,
      offsets: [
        {
          payoutCode: nextRow.code,
          offsetPaise: 4_888_889,
          balanceAfterPaise: 0,
          by: { id: accounts.id },
        },
      ],
    });
    expect(await reread(next.id)).toMatchObject({
      status: 'DUE',
      adjustmentPaise: -4_888_889,
    });
    expect((await reread(p.id)).liability?.clawbackOpenPaise).toBe(0);
    await expectConsistent(next.id);
    await expectConsistent(p.id);
    const adj = await prisma.vendorPayoutAdjustment.findFirstOrThrow({
      where: { payoutId: next.id },
    });
    expect(adj.amountPaise).toBe(-4_888_889);

    // Once: a second net, or marking it recovered, is refused and nothing is adjusted twice.
    const third = await payout();
    expect((await net(c.boss, id, third.id)).status).toBe(409);
    expect(
      (await post(c.accounts, `/vendor-payouts/liabilities/${id}/recover`))
        .status,
    ).toBe(409);
    expect((await reread(third.id)).adjustmentPaise).toBe(0);
  });

  it('refuses a paid target and another vendor', async () => {
    const { id } = await openClawback();
    const paidTarget = await payout();
    expect((await pay(c.accounts, paidTarget.id)).status).toBe(200);
    expect((await net(c.accounts, id, paidTarget.id)).status).toBe(409);

    const otherVendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} other agency`,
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
    });
    vendorIds.push(otherVendor.id);
    const foreign = await payout();
    await prisma.vendorPayout.update({
      where: { id: foreign.id },
      data: { vendorId: otherVendor.id },
    });
    expect((await net(c.accounts, id, foreign.id)).status).toBe(400);
    await prisma.vendorPayout.update({
      where: { id: foreign.id },
      data: { vendorId },
    });
  });

  it('applies what fits, carries the balance to the next payout and clears it there', async () => {
    const { p, id } = await openClawback();
    // Nothing is taken by approving: a later payout is untouched until a net.
    const a = await payout();
    const b = await payout();
    const c3 = await payout();
    expect(await reread(a.id)).toMatchObject({ adjustmentPaise: 0 });
    // Payout A owes 3,000,000 after a cut, so it takes 2,999,999 and stays due above what is paid.
    await post(c.accounts, `/vendor-payouts/${a.id}/adjust`, {
      amountPaise: -2_000_000,
      reason: 'Test cut.',
    }).expect(200);
    const first = await net(c.accounts, id, a.id);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({
      remainingPaise: 1_888_890,
      recoveredAt: null,
      offsets: [{ offsetPaise: 2_999_999, balanceAfterPaise: 1_888_890 }],
    });
    expect(await reread(a.id)).toMatchObject({
      status: 'DUE',
      adjustmentPaise: -4_999_999,
      outstandingPaise: 1,
    });
    expect((await reread(p.id)).liability?.clawbackOpenPaise).toBe(1_888_890);
    // The same payout cannot take more: nothing above what is paid is left.
    expect((await net(c.accounts, id, a.id)).status).toBe(409);

    const second = await net(c.boss, id, b.id);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body).toMatchObject({ remainingPaise: 0 });
    expect(second.body.recoveredAt).not.toBeNull();
    expect(
      second.body.offsets.map(
        (o: { balanceAfterPaise: number }) => o.balanceAfterPaise,
      ),
    ).toEqual([1_888_890, 0]);
    expect((await reread(b.id)).adjustmentPaise).toBe(-1_888_890);
    expect((await reread(c3.id)).adjustmentPaise).toBe(0);
    expect((await reread(p.id)).liability?.clawbackOpenPaise).toBe(0);
    await expectConsistent(a.id);
    await expectConsistent(b.id);

    // Whole claw-back accounted for, in integer paise, and a third net is refused.
    const rows = await prisma.vendorPayoutLiabilityOffset.findMany({
      where: { liabilityId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.reduce((sum, r) => sum + r.offsetPaise, 0)).toBe(4_888_889);
    const adj = await prisma.vendorPayoutAdjustment.aggregate({
      where: { id: { in: rows.map((r) => r.adjustmentId) } },
      _sum: { amountPaise: true },
    });
    expect(adj._sum.amountPaise).toBe(-4_888_889);
    expect((await net(c.accounts, id, c3.id)).status).toBe(409);
    expect((await reread(c3.id)).adjustmentPaise).toBe(0);

    // Audit: an ADJUSTED row on each target, one CLAWBACK_OFFSET row per step on the source, each with the actor.
    const adjusted = await prisma.vendorPayoutEvent.findMany({
      where: {
        payoutId: { in: [a.id, b.id] },
        kind: 'ADJUSTED',
        byId: { in: [accounts.id, boss.id] },
      },
    });
    expect(adjusted.length).toBeGreaterThanOrEqual(2);
    const steps = await prisma.vendorPayoutEvent.findMany({
      where: { payoutId: p.id, kind: 'CLAWBACK_OFFSET' },
      orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
    });
    expect(steps.map((e) => e.byId)).toEqual([accounts.id, boss.id]);

    // The history shows the offsets and the balance.
    const ledger = await get(c.accounts, `/vendor-payouts/${p.id}/ledger`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.liabilities[0].offsets).toHaveLength(2);
  });

  it('marks only what is left by hand after a part was netted', async () => {
    const { id } = await openClawback();
    const small = await payout();
    await post(c.accounts, `/vendor-payouts/${small.id}/adjust`, {
      amountPaise: -200_000,
      reason: 'Test cut.',
    }).expect(200);
    const part = await net(c.accounts, id, small.id);
    expect(part.status, JSON.stringify(part.body)).toBe(200);
    expect(part.body).toMatchObject({ remainingPaise: 88_890 });
    expect((await reread(small.id)).adjustmentPaise).toBe(-4_999_999);
    const done = await post(
      c.accounts,
      `/vendor-payouts/liabilities/${id}/recover`,
    );
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ remainingPaise: 0 });
    expect(done.body.offsets).toHaveLength(1);
    expect((await net(c.accounts, id, (await payout()).id)).status).toBe(409);
    // The hand recovery states what it cleared, so offsets plus that amount equal the claw-back.
    const ev = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payout: { vendorId }, kind: 'CLAWBACK_RECOVERED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(ev.note).toContain(formatRupees(88_890));
  });

  it('never takes more than the claw-back when a net races a hand recovery or two nets race', async () => {
    const { id } = await openClawback();
    const a = await payout();
    const b = await payout();
    const [r1, r2, r3] = await Promise.all([
      net(c.accounts, id, a.id),
      net(c.boss, id, b.id),
      post(c.accounts, `/vendor-payouts/liabilities/${id}/recover`),
    ]);
    // Exactly one of the three took the balance; the others were refused, never a 5xx.
    const statuses = [r1.status, r2.status, r3.status];
    const seen = JSON.stringify([r1, r2, r3].map((r) => [r.status, r.body]));
    expect(
      statuses.filter((x) => x === 200),
      seen,
    ).toHaveLength(1);
    expect(
      statuses.filter((x) => x === 409),
      seen,
    ).toHaveLength(2);
    const row = await prisma.vendorPayoutLiability.findUniqueOrThrow({
      where: { id },
      include: { offsets: true },
    });
    const sum = row.offsets.reduce((t, o) => t + o.offsetPaise, 0);
    expect(sum).toBeLessThanOrEqual(row.clawbackPaise ?? 0);
    expect(row.recoveredAt).not.toBeNull();
    const recovers = await prisma.vendorPayoutEvent.count({
      where: { payoutId: row.payoutId, kind: 'CLAWBACK_RECOVERED' },
    });
    expect(recovers).toBe(r3.status === 200 ? 1 : 0);
  });

  it('keeps a liability out of reach of other roles and of a manager who does not run the vendor', async () => {
    const { id, p } = await openClawback();
    const next = await payout();
    const recruiter = await createDeepa('RECRUITER', manager.id);
    const rc = await sessionFor(recruiter);
    expect((await net(c.other, id, next.id)).status).toBe(403);
    expect((await net(rc, id, next.id)).status).toBe(403);
    expect((await net(c.tl, id, next.id)).status).toBe(403);
    expect((await reread(next.id)).adjustmentPaise).toBe(0);
    // Outside the manager's own vendors the payout and its history are 404, not 403.
    expect((await get(c.other, `/vendor-payouts/${p.id}/ledger`)).status).toBe(
      404,
    );
  });

  it('nets a claw-back at most once when two nets race against different payouts', async () => {
    const { id } = await openClawback();
    const a = await payout();
    const b = await payout();
    const [ra, rb] = await Promise.all([
      net(c.accounts, id, a.id),
      net(c.boss, id, b.id),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const adjusted = [
      (await reread(a.id)).adjustmentPaise,
      (await reread(b.id)).adjustmentPaise,
    ];
    expect(adjusted.filter((v) => v === -4_888_889)).toHaveLength(1);
    expect(adjusted.filter((v) => v === 0)).toHaveLength(1);
    const rows = await prisma.vendorPayoutAdjustment.findMany({
      where: { payoutId: { in: [a.id, b.id] } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].amountPaise).toBe(-4_888_889);
  });

  it('takes back the target payout approval and answers 404 for an unknown liability', async () => {
    const { id } = await openClawback();
    const next = await payout();
    await prisma.vendorPayout.update({
      where: { id: next.id },
      data: { approvedAt: new Date(), approvedById: boss.id },
    });
    expect((await net(c.boss, id, next.id)).status).toBe(200);
    const row = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: next.id },
      select: { approvedAt: true },
    });
    expect(row.approvedAt).toBeNull();
    expect((await net(c.boss, randomUUID(), next.id)).status).toBe(404);
  });
});
