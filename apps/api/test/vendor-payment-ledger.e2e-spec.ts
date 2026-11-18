import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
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
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-852 (F-119, D-255 to D-257): part payments, adjustments and payment references on a vendor payout.
const TODAY = indiaDay(new Date());

describe('Vendor payment ledger (e2e)', () => {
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
  const pay = (cookie: string, id: string, body: object = {}) =>
    payAfterApproval(prisma, boss.id, (c, i, b) =>
      post(c, `/vendor-payouts/${i}/pay`, {
        paidOn: TODAY,
        method: 'BANK_TRANSFER',
        ...b,
      }),
    )(cookie, id, body);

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

  it('part payments leave the payout due until the payments add up, then it is paid', async () => {
    const p = await payout();
    expect(p).toMatchObject({
      amountPaise: 5_000_000,
      paidPaise: 0,
      outstandingPaise: 5_000_000,
    });

    const first = await pay(c.accounts, p.id, {
      amountPaise: 2_000_000,
      tdsPaise: 200_000,
      reference: `UTR-${run}-1`,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({
      status: 'DUE',
      paidPaise: 2_000_000,
      outstandingPaise: 3_000_000,
      paidOn: null,
      reference: null,
    });

    // More than is owed is a 400 that names the amount.
    const over = await pay(c.accounts, p.id, { amountPaise: 3_000_001 });
    expect(over.status).toBe(400);
    expect(over.body.message).toContain('₹30,000');

    // Leaving the amount out pays what is left, and that settles the payout.
    const last = await pay(c.boss, p.id, {
      tdsPaise: 300_000,
      reference: `UTR-${run}-2`,
    });
    expect(last.status, JSON.stringify(last.body)).toBe(200);
    expect(last.body).toMatchObject({
      status: 'PAID',
      paidPaise: 5_000_000,
      outstandingPaise: 0,
      tdsPaise: 500_000,
      reference: `UTR-${run}-2`,
    });
    expect((await pay(c.accounts, p.id)).status).toBe(409);
    await expectConsistent(p.id);

    const ledger = await get(c.accounts, `/vendor-payouts/${p.id}/ledger`);
    expect(ledger.status).toBe(200);
    expect(ledger.body.payments).toHaveLength(2);
    expect(ledger.body.payments[0]).toMatchObject({
      amountPaise: 2_000_000,
      tdsPaise: 200_000,
      reference: `UTR-${run}-1`,
      reversedAt: null,
    });

    // A payment reference finds the payout.
    const found = await get(
      c.boss,
      `/vendor-payouts?q=${encodeURIComponent(`UTR-${run}-1`)}&pageSize=100`,
    );
    expect(found.body.items.map((i: PayoutBody) => i.id)).toEqual([p.id]);
  });

  it('two payments at once never pay more than is owed', async () => {
    const p = await payout();
    const results = await Promise.all([
      pay(c.accounts, p.id, { amountPaise: 3_000_000 }),
      pay(c.boss, p.id, { amountPaise: 3_000_000 }),
      pay(c.accounts, p.id, { amountPaise: 3_000_000 }),
    ]);
    const codes = results.map((r) => r.status).sort();
    expect(codes, JSON.stringify(results.map((r) => r.body))).toEqual([
      200, 400, 400,
    ]);
    expect((await reread(p.id)).paidPaise).toBe(3_000_000);
    await expectConsistent(p.id);
  });

  it('an adjustment changes what is owed, in the list totals and the statement', async () => {
    const before = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&pageSize=1`,
    );
    const p = await payout();
    const deduct = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -500_000,
      reason: 'Replacement fee held back.',
    });
    expect(deduct.status, JSON.stringify(deduct.body)).toBe(200);
    expect(deduct.body).toMatchObject({
      amountPaise: 5_000_000,
      adjustmentPaise: -500_000,
      outstandingPaise: 4_500_000,
    });
    const add = await post(c.boss, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: 100_000,
      reason: 'Bonus for the quick joining.',
    });
    expect(add.body).toMatchObject({
      adjustmentPaise: -400_000,
      outstandingPaise: 4_600_000,
    });

    const after = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&pageSize=1`,
    );
    expect(after.body.totals.duePaise - before.body.totals.duePaise).toBe(
      4_600_000,
    );

    // The statement closes on the same figure the payouts list owes.
    const statement = await get(
      c.boss,
      `/vendors/${vendorId}/statement?pageSize=100`,
    );
    expect(statement.status).toBe(200);
    expect(statement.body.totals.closingPaise).toBe(after.body.totals.duePaise);
    const kinds = (
      statement.body.items as { kind: string; code: number | null }[]
    )
      .filter((l) => l.code !== null)
      .map((l) => l.kind);
    expect(kinds).toContain('ADJUSTMENT');

    // Owed can't be taken down to what is paid; a paid payout isn't adjusted.
    await pay(c.accounts, p.id, { amountPaise: 4_000_000 }).expect(200);
    const low = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -600_000,
      reason: 'Too much.',
    });
    expect(low.status).toBe(400);
    await pay(c.accounts, p.id).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -1,
      reason: 'Late.',
    }).expect(409);
    await expectConsistent(p.id);
    const closed = await get(
      c.boss,
      `/vendors/${vendorId}/statement?pageSize=100`,
    );
    const live = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&pageSize=1`,
    );
    expect(closed.body.totals.closingPaise).toBe(live.body.totals.duePaise);
  });

  it('validates an adjustment and keeps it to Owner and Accounts', async () => {
    const p = await payout();
    const path = `/vendor-payouts/${p.id}/adjust`;
    expect(
      (await post(c.accounts, path, { amountPaise: 0, reason: 'x' })).status,
    ).toBe(400);
    expect(
      (await post(c.accounts, path, { amountPaise: -5, reason: ' ' })).status,
    ).toBe(400);
    expect(
      (await post(c.accounts, path, { amountPaise: 1.5, reason: 'x' })).status,
    ).toBe(400);
    expect(
      (await post(c.accounts, path, { amountPaise: -6_000_000, reason: 'x' }))
        .status,
    ).toBe(400);
    for (const who of ['manager', 'tl']) {
      expect(
        (await post(c[who], path, { amountPaise: -5, reason: 'x' })).status,
      ).toBe(403);
    }
    expect((await get(c.tl, `/vendor-payouts/${p.id}/ledger`)).status).toBe(
      403,
    );
    // A Manager reads the ledger of their own vendor's payout; another Manager gets a 404.
    expect(
      (await get(c.manager, `/vendor-payouts/${p.id}/ledger`)).status,
    ).toBe(200);
    expect((await get(c.other, `/vendor-payouts/${p.id}/ledger`)).status).toBe(
      404,
    );
    expect(
      (
        await post(c.manager, `/vendor-payouts/${p.id}/pay`, {
          paidOn: '2026-11-04',
          method: 'UPI',
        })
      ).status,
    ).toBe(403);
    expect((await pay(c.accounts, p.id, { amountPaise: 0 })).status).toBe(400);
  });

  it('reverses one payment at a time and a reversed payment counts for nothing', async () => {
    const p = await payout();
    await pay(c.accounts, p.id, {
      amountPaise: 1_000_000,
      reference: `R-${run}-a`,
    }).expect(200);
    await pay(c.accounts, p.id, {
      amountPaise: 1_500_000,
      reference: `R-${run}-b`,
    }).expect(200);
    await pay(c.accounts, p.id).expect(200);
    expect((await reread(p.id)).status).toBe('PAID');

    const ledger = (await get(c.boss, `/vendor-payouts/${p.id}/ledger`)).body;
    const first = ledger.payments[0].id as string;

    // Reversing the first payment by id leaves the others in force; the payout is due again.
    const one = await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Wrong account.',
      paymentId: first,
    });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body).toMatchObject({
      status: 'DUE',
      paidPaise: 4_000_000,
      outstandingPaise: 1_000_000,
      paidOn: null,
    });
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Again.',
      paymentId: first,
    }).expect(409);
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Foreign.',
      paymentId: randomUUID(),
    }).expect(404);

    // With no id the latest one in force goes.
    const two = await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Bank bounced it.',
    });
    expect(two.body).toMatchObject({ paidPaise: 1_500_000 });
    const events = await prisma.vendorPayoutEvent.findMany({
      where: { payoutId: p.id },
      orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
      select: { kind: true },
    });
    expect(events.map((e) => e.kind)).toEqual([
      'CREATED',
      'PART_PAID',
      'PART_PAID',
      'PAID',
      'PART_REVERSED',
      'APPROVAL_REVOKED',
      'PART_REVERSED',
    ]);
    const after = (await get(c.boss, `/vendor-payouts/${p.id}/ledger`)).body;
    expect(
      after.payments.filter((x: { reversedAt: string | null }) => x.reversedAt),
    ).toHaveLength(2);
    expect(after.payments[0]).toMatchObject({
      reversalReason: 'Wrong account.',
    });

    // The last payment standing: reversing it is a plain REVERSED, and the statement shows no payment.
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Undo all.',
    }).expect(200);
    const lines = (
      await get(c.boss, `/vendors/${vendorId}/statement?pageSize=100`)
    ).body.items as { kind: string; code: number | null }[];
    const code = (
      await prisma.vendorPayout.findUniqueOrThrow({ where: { id: p.id } })
    ).code;
    expect(
      lines.filter((l) => l.code === code && l.kind === 'PAYMENT'),
    ).toHaveLength(0);
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Nothing.',
    }).expect(409);
    await expectConsistent(p.id);
  });

  it('a payout with a part payment is not cancelled by hand', async () => {
    const p = await payout();
    await pay(c.accounts, p.id, { amountPaise: 1_000_000 }).expect(200);
    const res = await post(c.accounts, `/vendor-payouts/${p.id}/cancel`, {
      reason: 'Left.',
    });
    expect(res.status).toBe(409);
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Back out.',
    }).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/cancel`, {
      reason: 'Left.',
    }).expect(200);
  });

  it('a part-paid payout stays when its candidate leaves Joined', async () => {
    const p = await payout();
    await pay(c.accounts, p.id, { amountPaise: 1_000_000 }).expect(200);
    const row = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: p.id },
      select: { joining: { select: { submissionId: true } } },
    });
    await post(c.boss, `/submissions/${row.joining.submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    expect((await reread(p.id)).status).toBe('DUE');
    // Reversing its only payment now cancels it, as for a paid payout.
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Left.',
    }).expect(200);
    expect((await reread(p.id)).status).toBe('CANCELLED');
    await expectConsistent(p.id);
  });
});
