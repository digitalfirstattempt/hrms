import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  bootApp,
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
  approval: string;
  approvedAt: string | null;
  approvedBy: { id: string } | null;
  heldAt: string | null;
  holdReason: string | null;
  replacementEndsOn: string | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-850 (F-117, D-325, D-326): vendor payout approval, holds and the payment gate.
const TODAY = indiaDay(new Date());

describe('Vendor payout approval (e2e)', () => {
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

  const pay = (cookie: string, id: string, body: object = {}) =>
    post(cookie, `/vendor-payouts/${id}/pay`, {
      paidOn: TODAY,
      method: 'BANK_TRANSFER',
      ...body,
    });
  const step = (cookie: string, id: string, which: string, body?: object) =>
    post(cookie, `/vendor-payouts/${id}/${which}`, body);
  const REASON = { reason: 'Waiting for the client to confirm the joining.' };
  const eventKinds = async (id: string) =>
    (
      await prisma.vendorPayoutEvent.findMany({
        where: { payoutId: id },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        select: { kind: true },
      })
    ).map((e) => e.kind);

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
  });

  afterAll(async () => {
    await deleteInvoices(prisma, invoiceIds);
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId: { in: vendorIds } } };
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

  it('a payout past its due day is eligible; a Manager approves it, with an audit row, and the filter and totals agree', async () => {
    const p = await payout();
    expect(p).toMatchObject({
      approval: 'ELIGIBLE',
      approvedAt: null,
      heldAt: null,
    });
    const res = await step(c.manager, p.id, 'approve').expect(200);
    expect(res.body).toMatchObject({
      approval: 'APPROVED',
      status: 'DUE',
      approvedBy: { id: manager.id },
    });
    expect(res.body.approvedAt).toBeTruthy();
    expect(await eventKinds(p.id)).toEqual(['CREATED', 'APPROVED']);
    const event = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: p.id, kind: 'APPROVED' },
    });
    expect(event).toMatchObject({
      byId: manager.id,
      fromStatus: 'DUE',
      toStatus: 'DUE',
    });
    const list = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&approval=APPROVED`,
    ).expect(200);
    expect(list.body.items.map((i: PayoutBody) => i.id)).toContain(p.id);
    expect(list.body.approvals.approvedCount).toBe(list.body.total);
    expect(list.body.approvals).toMatchObject({
      eligibleCount: 0,
      heldCount: 0,
      pendingCount: 0,
    });
    // The same payout is not in the eligible list any more.
    const eligible = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&approval=ELIGIBLE`,
    ).expect(200);
    expect(eligible.body.items.map((i: PayoutBody) => i.id)).not.toContain(
      p.id,
    );
  });

  it('refuses a second approval, an approval before the due day, and one on a paid payout', async () => {
    const p = await payout();
    await step(c.boss, p.id, 'approve').expect(200);
    expect((await step(c.boss, p.id, 'approve')).status).toBe(409);
    const later = await payout(laterVendorId, 60_000_000);
    expect(later.approval).toBe('PENDING');
    const early = await step(c.boss, later.id, 'approve');
    expect(early.status).toBe(409);
    expect(early.body.message).toContain(
      "can't be approved yet: its due day or replacement period has not ended",
    );
    await pay(c.accounts, p.id).expect(200);
    expect((await reread(p.id)).approval).toBe('PAID');
    expect((await step(c.boss, p.id, 'approve')).status).toBe(409);
    expect((await step(c.boss, p.id, 'hold', REASON)).status).toBe(409);
  });

  it('only the Owner can approve and pay a blocked payout anyway, with a reason that is kept on the event row (T-1210)', async () => {
    const p = await payout(vendorId, undefined, false);
    expect(p.eligibility).toBe('BLOCKED');
    const why = {
      overrideReason: 'The client confirmed payment is on its way.',
    };
    // No reason: the usual refusal. A reason from a Manager or Accounts: 403 and nothing written.
    expect((await step(c.boss, p.id, 'approve')).status).toBe(409);
    expect((await step(c.manager, p.id, 'approve', why)).status).toBe(403);
    expect((await step(c.accounts, p.id, 'approve', why)).status).toBe(403);
    expect((await reread(p.id)).approval).not.toBe('APPROVED');
    const approved = await step(c.boss, p.id, 'approve', why).expect(200);
    expect(approved.body.approval).toBe('APPROVED');
    const event = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: p.id, kind: 'APPROVED' },
    });
    expect(event.byId).toBe(boss.id);
    expect(event.note).toBe(`Eligibility override: ${why.overrideReason}`);
    // Paying: still blocked without the override, Accounts cannot use it, the Owner can.
    const refused = await pay(c.accounts, p.id);
    expect(refused.status).toBe(409);
    expect((await pay(c.accounts, p.id, why)).status).toBe(403);
    expect((await pay(c.boss, p.id, { overrideReason: '   ' })).status).toBe(
      409,
    );
    const paid = await pay(c.boss, p.id, why).expect(200);
    expect(paid.body.status).toBe('PAID');
    const paidEvent = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: p.id, kind: 'PAID' },
    });
    expect(paidEvent.note).toBe(`Eligibility override: ${why.overrideReason}`);
    await expectConsistent(p.id);
  });

  it('an override reason on an eligible payout changes nothing', async () => {
    const p = await payout();
    const res = await step(c.manager, p.id, 'approve', {
      overrideReason: 'not needed',
    }).expect(200);
    expect(res.body.approval).toBe('APPROVED');
    const event = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: p.id, kind: 'APPROVED' },
    });
    expect(event.note).toBeNull();
  });

  it('refuses to pay until approved, and pays once it is', async () => {
    const p = await payout();
    const refused = await pay(c.accounts, p.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('not approved yet');
    await step(c.manager, p.id, 'approve').expect(200);
    await pay(c.accounts, p.id, { amountPaise: 1_000_000 }).expect(200);
    // A part payment keeps the approval, so the rest can be paid.
    expect((await reread(p.id)).approval).toBe('APPROVED');
    await pay(c.accounts, p.id).expect(200);
    await expectConsistent(p.id);
  });

  it('a hold blocks payment and approval; Accounts may hold but only the Owner or a Manager releases', async () => {
    const p = await payout();
    await step(c.manager, p.id, 'approve').expect(200);
    expect((await step(c.accounts, p.id, 'hold', {})).status).toBe(400);
    expect(
      (await step(c.accounts, p.id, 'hold', { reason: '  ' })).status,
    ).toBe(400);
    const held = await step(c.accounts, p.id, 'hold', REASON).expect(200);
    expect(held.body).toMatchObject({
      approval: 'HELD',
      approvedAt: null,
      approvedBy: null,
      holdReason: REASON.reason,
    });
    expect(held.body.heldBy.id).toBe(accounts.id);
    const blocked = await pay(c.accounts, p.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toContain('on hold');
    expect((await step(c.manager, p.id, 'approve')).status).toBe(409);
    expect((await step(c.accounts, p.id, 'hold', REASON)).status).toBe(409);
    expect((await step(c.accounts, p.id, 'release')).status).toBe(403);
    const list = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&approval=HELD`,
    ).expect(200);
    expect(list.body.items.map((i: PayoutBody) => i.id)).toContain(p.id);
    expect(list.body.approvals.heldCount).toBe(list.body.total);
    const released = await step(c.manager, p.id, 'release').expect(200);
    // Released, it is not approved again: it waits for a fresh approval.
    expect(released.body).toMatchObject({
      approval: 'ELIGIBLE',
      heldAt: null,
      holdReason: null,
    });
    expect((await pay(c.accounts, p.id)).status).toBe(409);
    expect((await step(c.manager, p.id, 'release')).status).toBe(409);
    await step(c.manager, p.id, 'approve').expect(200);
    await pay(c.accounts, p.id).expect(200);
    expect(await eventKinds(p.id)).toEqual([
      'CREATED',
      'APPROVED',
      'HELD',
      'RELEASED',
      'APPROVED',
      'PAID',
    ]);
    const heldEvent = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: p.id, kind: 'HELD' },
    });
    expect(heldEvent).toMatchObject({ byId: accounts.id, note: REASON.reason });
  });

  it('a payout not yet due can be held and released, and stays pending', async () => {
    const p = await payout(laterVendorId, 60_000_000);
    expect(
      (await step(c.boss, p.id, 'hold', REASON).expect(200)).body.approval,
    ).toBe('HELD');
    const released = await step(c.boss, p.id, 'release').expect(200);
    expect(released.body.approval).toBe('PENDING');
    const pending = await get(
      c.boss,
      `/vendor-payouts?vendorId=${laterVendorId}&approval=PENDING`,
    ).expect(200);
    expect(pending.body.items.map((i: PayoutBody) => i.id)).toContain(p.id);
    expect(pending.body.approvals.pendingCount).toBe(pending.body.total);
  });

  it('takes an approval back with a reason, and an adjustment takes it back too', async () => {
    const p = await payout();
    expect(
      (await step(c.accounts, p.id, 'revoke-approval', REASON)).status,
    ).toBe(409);
    await step(c.boss, p.id, 'approve').expect(200);
    expect((await step(c.accounts, p.id, 'revoke-approval', {})).status).toBe(
      400,
    );
    const revoked = await step(
      c.accounts,
      p.id,
      'revoke-approval',
      REASON,
    ).expect(200);
    expect(revoked.body).toMatchObject({
      approval: 'ELIGIBLE',
      approvedAt: null,
    });
    await step(c.boss, p.id, 'approve').expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -100_000,
      reason: 'Short placement.',
    }).expect(200);
    expect((await reread(p.id)).approval).toBe('ELIGIBLE');
    expect((await pay(c.accounts, p.id)).status).toBe(409);
    // The adjustment and the revoke it causes share one transaction, so their order is not defined.
    const kinds = await eventKinds(p.id);
    expect(kinds.slice(0, 4)).toEqual([
      'CREATED',
      'APPROVED',
      'APPROVAL_REVOKED',
      'APPROVED',
    ]);
    expect(kinds.slice(4).sort()).toEqual(['ADJUSTED', 'APPROVAL_REVOKED']);
  });

  it('reversing the payment of a paid payout takes the approval back, so paying again needs a fresh approval', async () => {
    const p = await payout();
    await step(c.manager, p.id, 'approve').expect(200);
    await pay(c.accounts, p.id).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Paid to the wrong account.',
    }).expect(200);
    const after = await reread(p.id);
    expect(after.status).toBe('DUE');
    expect(after.approvedAt).toBeNull();
    expect(after.approval).toBe('ELIGIBLE');
    const again = await pay(c.accounts, p.id);
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('not approved yet');
    expect((await eventKinds(p.id)).slice(-2)).toEqual([
      'REVERSED',
      'APPROVAL_REVOKED',
    ]);
    await step(c.manager, p.id, 'approve').expect(200);
    await pay(c.accounts, p.id).expect(200);
    await expectConsistent(p.id);
  });

  it('two approvals at once approve once', async () => {
    const p = await payout();
    const results = await Promise.all([
      step(c.boss, p.id, 'approve'),
      step(c.manager, p.id, 'approve'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      (await eventKinds(p.id)).filter((k) => k === 'APPROVED'),
    ).toHaveLength(1);
  });

  it('a cancelled payout has no approval steps, and a hold does not stop its cancel', async () => {
    const p = await payout();
    await step(c.accounts, p.id, 'hold', REASON).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/cancel`, {
      reason: 'Left in the first week.',
    }).expect(200);
    const row = await reread(p.id);
    expect(row.approval).toBe('CANCELLED');
    expect((await step(c.boss, p.id, 'release')).status).toBe(409);
    expect((await step(c.boss, p.id, 'approve')).status).toBe(409);
  });

  it('only the Owner and a Manager approve; Accounts hold; TL and Recruiter are refused; scope is the Manager own vendors', async () => {
    const p = await payout();
    for (const role of ['accounts', 'tl']) {
      expect((await step(c[role]!, p.id, 'approve')).status).toBe(403);
    }
    expect((await step(c.tl, p.id, 'hold', REASON)).status).toBe(403);
    expect((await step(c.tl, p.id, 'revoke-approval', REASON)).status).toBe(
      403,
    );
    expect((await step(c.tl, p.id, 'release')).status).toBe(403);
    // Another Manager's vendor: 404 on every step, nothing changes.
    expect((await step(c.other, p.id, 'approve')).status).toBe(404);
    expect((await step(c.other, p.id, 'hold', REASON)).status).toBe(404);
    expect((await step(c.other, p.id, 'release')).status).toBe(404);
    expect((await step(c.manager, randomUUID(), 'approve')).status).toBe(404);
    expect((await step(c.manager, 'not-a-uuid', 'approve')).status).toBe(400);
    expect((await reread(p.id)).approval).toBe('ELIGIBLE');
    // The Owner approves too, and the write needs the header.
    expect(
      (
        await http()
          .post(`/api/v1/vendor-payouts/${p.id}/approve`)
          .set('Cookie', c.boss)
      ).status,
    ).toBe(403);
    expect(
      (
        await http()
          .post(`/api/v1/vendor-payouts/${p.id}/approve`)
          .set('X-Requested-With', 'fetch')
      ).status,
    ).toBe(401);
    await step(c.boss, p.id, 'approve').expect(200);
  });
});
