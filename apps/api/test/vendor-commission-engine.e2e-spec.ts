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
  replacementEndsOn: string | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-849 (F-116, D-297 to D-299): commission eligibility on vendor payouts.
const TODAY = indiaDay(new Date());

describe('Vendor commission engine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
  let laterVendorId: string;

  /** A ₹50,000 flat payout (5,000,000 paise) raised by moving a vendor's candidate to Joined. */
  async function payout(
    forVendor: string = vendorId,
    ctc?: number,
  ): Promise<PayoutBody> {
    const candidate = await prisma.candidate.create({
      data: {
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
      select: { id: true },
    });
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
