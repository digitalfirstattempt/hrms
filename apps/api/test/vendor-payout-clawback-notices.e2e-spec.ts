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
  vendorOpenClawbackPaise: number | null;
  openClawbackLiabilityId: string | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-2320 (D-22320): claw-back notices and the open balance offered on a new due payout.
const TODAY = indiaDay(new Date());

describe('Vendor claw-back notices and offer (e2e)', () => {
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
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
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

  const told = (
    kind: 'VENDOR_CLAWBACK_PROPOSED' | 'VENDOR_CLAWBACK_APPROVED',
  ) =>
    prisma.notification.findMany({
      where: { kind, userId: { in: userIds } },
      select: { userId: true, message: true },
    });

  it('tells the vendor Manager, Owner and Accounts on propose and approve, amounts for money roles only', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.accounts, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;

    // Propose: the Owner and the vendor's Manager, never the person who recorded it.
    const proposed = await told('VENDOR_CLAWBACK_PROPOSED');
    expect(proposed.map((n) => n.userId).sort()).toEqual(
      [boss.id, manager.id].sort(),
    );
    const rupees = formatRupees(made.body.amountPaise);
    expect(proposed.find((n) => n.userId === boss.id)?.message).toContain(
      rupees,
    );
    expect(
      proposed.find((n) => n.userId === manager.id)?.message,
    ).not.toContain(rupees);
    expect(await told('VENDOR_CLAWBACK_APPROVED')).toHaveLength(0);

    // Approve: Accounts and the Manager, not the Owner who approved; a repeat is refused and tells nobody twice.
    await post(c.boss, `/vendor-payouts/liabilities/${id}/approve`).expect(200);
    const approved = await told('VENDOR_CLAWBACK_APPROVED');
    expect(approved.map((n) => n.userId).sort()).toEqual(
      [accounts.id, manager.id].sort(),
    );
    expect(approved.find((n) => n.userId === accounts.id)?.message).toContain(
      formatRupees(4_888_889),
    );
    expect(
      (await post(c.boss, `/vendor-payouts/liabilities/${id}/approve`)).status,
    ).toBe(409);
    expect(await told('VENDOR_CLAWBACK_APPROVED')).toHaveLength(2);

    // Clear the balance so the next case starts with none open for this vendor.
    await post(c.accounts, `/vendor-payouts/liabilities/${id}/recover`).expect(
      200,
    );

    // The vendor portal sees none of it.
    expect(
      await prisma.vendorNotification.count({
        where: {
          vendorId,
          kind: {
            in: ['VENDOR_CLAWBACK_PROPOSED', 'VENDOR_CLAWBACK_APPROVED'],
          },
        },
      }),
    ).toBe(0);
  });

  it('offers the open balance on a new due payout, applies nothing, and drops it after Net now', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    const id = made.body.id as string;
    // Proposed only: nothing is offered yet.
    expect((await payout()).vendorOpenClawbackPaise).toBeNull();
    await post(c.manager, `/vendor-payouts/liabilities/${id}/approve`).expect(
      200,
    );

    const next = await payout();
    expect(next).toMatchObject({
      status: 'DUE',
      vendorOpenClawbackPaise: 4_888_889,
      openClawbackLiabilityId: id,
      adjustmentPaise: 0,
    });
    // Nothing is deducted automatically.
    expect((await reread(next.id)).adjustmentPaise).toBe(0);
    // The paid payout it arose on is not offered anything.
    expect((await reread(p.id)).vendorOpenClawbackPaise).toBeNull();

    const done = await net(c.accounts, id, next.id);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const after = await reread(next.id);
    expect(after.vendorOpenClawbackPaise).toBeNull();
    expect(after.adjustmentPaise).toBe(-4_888_889);
    await expectConsistent(next.id);
  });
});
