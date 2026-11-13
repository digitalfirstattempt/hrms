import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Prisma } from './../src/generated/prisma/client.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  deleteHelperInvoices,
  sessionFor,
  userIds,
} from './helpers.js';

const TODAY = indiaDay(new Date());
const randomPhone = () =>
  `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
const MAX_PAYOUT_PAISE = 2_147_483_647;

type PayoutBody = {
  id: string;
  status: string;
  amountPaise: number;
  adjustmentPaise: number;
};

/** Vendor payouts: unknown and cancelled payouts on every step, liability amount guards, adjustment limits and the forecast order. */
describe('Vendor payouts coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;
  let vendorId: string;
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

  async function makeVendor(extra: object = {}) {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)} agency`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        payoutKind: 'FLAT',
        payoutFlatPaise: 5_000_000,
        payoutDays: 0,
        replacementDays: 90,
        ...extra,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function candidateFor(
    vendor: string,
    name = `Deepa ${randomUUID().slice(0, 6)}`,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId: vendor,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    return candidate.id;
  }

  /** A flat payout raised by moving a vendor's candidate to Joined. */
  async function payout(): Promise<PayoutBody> {
    const candidate = await candidateFor(vendorId);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: addDays(TODAY, -2),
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
    ).expect(200);
    return (read.body.items as PayoutBody[]).find((p) => p.id === found.id)!;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Payouts Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${randomUUID().slice(0, 6)} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: { clientId, title: 'Telecaller', createdById: manager.id },
        select: { id: true },
      })
    ).id;
    vendorId = await makeVendor();
  });

  afterAll(async () => {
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
    for (const role of ['ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('answers 404 for a payout or liability that does not exist, on every step', async () => {
    const id = randomUUID();
    const dropped = { reason: 'DROPOUT', droppedOn: TODAY };
    for (const [cookie, path, body] of [
      [c.boss, `/vendor-payouts/${id}/approve`, {}],
      [c.boss, `/vendor-payouts/${id}/release`, {}],
      [c.boss, `/vendor-payouts/${id}/hold`, { reason: 'Check.' }],
      [c.boss, `/vendor-payouts/${id}/revoke-approval`, { reason: 'Check.' }],
      [
        c.accounts,
        `/vendor-payouts/${id}/adjust`,
        { amountPaise: 100, reason: 'Fee.' },
      ],
      [
        c.accounts,
        `/vendor-payouts/${id}/pay`,
        { paidOn: TODAY, method: 'UPI' },
      ],
      [c.accounts, `/vendor-payouts/${id}/reverse`, { reason: 'Wrong.' }],
      [c.accounts, `/vendor-payouts/${id}/cancel`, { reason: 'Gone.' }],
      [c.accounts, `/vendor-payouts/${id}/liabilities`, dropped],
      [c.boss, `/vendor-payouts/liabilities/${id}/approve`, {}],
      [c.boss, `/vendor-payouts/liabilities/${id}/reject`, { note: 'No.' }],
      [c.accounts, `/vendor-payouts/liabilities/${id}/recover`, {}],
      [
        c.accounts,
        `/vendor-payouts/liabilities/${id}/net`,
        { payoutId: randomUUID() },
      ],
    ] as const) {
      const res = await post(cookie, path, body);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(404);
    }
    await get(c.boss, `/vendor-payouts/${id}/ledger`).expect(404);
  });

  it('refuses steps on a payout that is cancelled, with a sentence for each', async () => {
    const p = await payout();
    await post(c.accounts, `/vendor-payouts/${p.id}/cancel`, {
      reason: 'Candidate never started.',
    }).expect(200);
    const liability = await post(
      c.accounts,
      `/vendor-payouts/${p.id}/liabilities`,
      {
        reason: 'DROPOUT',
        droppedOn: addDays(TODAY, -1),
      },
    ).expect(409);
    expect(liability.body.message).toBe(
      'This payout is cancelled, so it carries no liability.',
    );
    const adjust = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: 1000,
      reason: 'Late fee.',
    }).expect(409);
    expect(adjust.body.message).toBe(
      "This payout is cancelled, so it can't be adjusted.",
    );
    const approve = await post(
      c.boss,
      `/vendor-payouts/${p.id}/approve`,
    ).expect(409);
    expect(approve.body.message).toBe(
      'This payout is cancelled, so it needs no approval.',
    );
    await post(c.boss, `/vendor-payouts/${p.id}/hold`, {
      reason: 'Check.',
    }).expect(409);
    expect(
      await prisma.vendorPayoutAdjustment.count({ where: { payoutId: p.id } }),
    ).toBe(0);
    expect(
      await prisma.vendorPayoutLiability.count({ where: { payoutId: p.id } }),
    ).toBe(0);
  });

  it('refuses a hold back when nothing is left on the payout, and an adjustment that makes it too large or too small', async () => {
    const p = await payout();
    const empty = await payout();
    await prisma.vendorPayout.update({
      where: { id: empty.id },
      data: { adjustmentPaise: -empty.amountPaise },
    });
    const nothing = await post(
      c.accounts,
      `/vendor-payouts/${empty.id}/liabilities`,
      {
        reason: 'DROPOUT',
        droppedOn: addDays(TODAY, -1),
      },
    ).expect(400);
    expect(nothing.body.message).toBe(
      'Nothing is left on this payout to hold back or take back.',
    );
    const big = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: MAX_PAYOUT_PAISE,
      reason: 'Too much.',
    }).expect(400);
    expect(big.body.message).toBe('The payout would be too large.');
    const low = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -p.amountPaise,
      reason: 'All of it.',
    }).expect(400);
    expect(low.body.message).toContain('which is not more than the');
    const fine = await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: 10_000,
      reason: 'Bonus.',
    }).expect(200);
    expect(fine.body.adjustmentPaise).toBe(10_000);
    // A hold back on a payout with a bad day: before joining, in the future, or after the period.
    for (const droppedOn of [
      addDays(TODAY, -30),
      addDays(TODAY, 1),
      addDays(TODAY, 400),
    ]) {
      await post(c.accounts, `/vendor-payouts/${p.id}/liabilities`, {
        reason: 'DROPOUT',
        droppedOn,
      }).expect(400);
    }
    expect(
      await prisma.vendorPayoutLiability.count({ where: { payoutId: p.id } }),
    ).toBe(0);
    for (const role of ['manager', 'tl']) {
      await post(c[role]!, `/vendor-payouts/${p.id}/adjust`, {
        amountPaise: 1,
        reason: 'No.',
      }).expect(403);
    }
    await post(c.otherManager, `/vendor-payouts/${p.id}/hold`, {
      reason: 'Not mine.',
    }).expect(404);
  });

  it('shows the forecast in due order, undated last, ties by candidate name then id, and totals', async () => {
    const vendor = await makeVendor({ payoutDays: 10 });
    const placement = async (
      name: string,
      joiningDay: string | null,
      amount?: number,
    ) => {
      const candidate = await candidateFor(vendor, name);
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate,
          requirementId,
          ownerId: manager.id,
          stage: 'SELECTED',
        },
        select: { id: true },
      });
      if (joiningDay) {
        await prisma.joining.create({
          data: {
            submissionId: submission.id,
            joiningDate: toDbDate(joiningDay),
            billingDays: 0,
            createdById: manager.id,
            annualCtcPaise: amount ?? null,
          },
        });
      }
      return submission.id;
    };
    const dayA = addDays(TODAY, 5);
    const early = await placement('Deepa Early', addDays(TODAY, 1));
    const twinOne = await placement('Deepa Twin', dayA);
    const twinTwo = await placement('Deepa Twin', dayA);
    const other = await placement('Deepa Another', dayA);
    const undated = await placement('Deepa Undated', null);
    const res = await get(
      c.boss,
      `/vendor-payouts/forecast?vendorId=${vendor}&pageSize=50`,
    ).expect(200);
    const ids = (res.body.items as { id: string }[]).map((i) => i.id);
    expect(ids[0]).toBe(early);
    expect(ids[1]).toBe(other);
    expect(ids.slice(2, 4)).toEqual([twinOne, twinTwo].sort());
    expect(ids[4]).toBe(undated);
    expect(res.body.totals).toMatchObject({
      count: 5,
      expectedPaise: 5 * 5_000_000,
      unpricedCount: 0,
    });
    expect(res.body.totals.nextDueOn).toBe(addDays(TODAY, 11));
    const search = await get(
      c.boss,
      `/vendor-payouts/forecast?vendorId=${vendor}&q=undated`,
    ).expect(200);
    expect(search.body.items.map((i: { id: string }) => i.id)).toEqual([
      undated,
    ]);
    // A Manager of other vendors sees none of these; TL gets 403.
    const hidden = await get(
      c.otherManager,
      `/vendor-payouts/forecast?vendorId=${vendor}`,
    ).expect(200);
    expect(hidden.body.items).toEqual([]);
    await get(c.tl, '/vendor-payouts/forecast').expect(403);
  });

  it('leaves a placement out of the forecast when its vendor has no payout terms', async () => {
    const bare = await makeVendor({
      payoutKind: null,
      payoutFlatPaise: null,
      payoutDays: null,
    });
    const candidate = await candidateFor(bare);
    await prisma.submission.create({
      data: {
        candidateId: candidate,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
    });
    const res = await get(
      c.boss,
      `/vendor-payouts/forecast?vendorId=${bare}`,
    ).expect(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.totals.count).toBe(0);
    expect(res.body.totals.nextDueOn).toBeNull();
  });

  it('counts a percent placement with no CTC as unpriced and reads past one batch of placements', async () => {
    const vendor = await makeVendor({
      payoutKind: 'PERCENT_OF_CTC',
      payoutBasisPoints: 800,
      payoutFlatPaise: null,
      payoutDays: 30,
    });
    const first = await candidateFor(vendor, 'Deepa Percent');
    const placement = await prisma.submission.create({
      data: {
        candidateId: first,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await prisma.joining.create({
      data: {
        submissionId: placement.id,
        joiningDate: toDbDate(addDays(TODAY, 3)),
        billingDays: 0,
        createdById: manager.id,
      },
    });
    const priced = await candidateFor(vendor, 'Deepa Priced');
    const pricedSub = await prisma.submission.create({
      data: {
        candidateId: priced,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await prisma.joining.create({
      data: {
        submissionId: pricedSub.id,
        joiningDate: toDbDate(addDays(TODAY, 4)),
        billingDays: 0,
        createdById: manager.id,
        annualCtcPaise: 60_000_000,
      },
    });
    const many = Array.from({ length: 500 }, (_, i) => ({
      agencyId,
      name: `Deepa Bulk ${i}`,
      phone: `6${String(100_000_000 + i + randomInt(0, 1)).padStart(9, '0')}`,
      ownerId: manager.id,
      vendorId: vendor,
      vendorConsentAt: new Date(),
    }));
    await prisma.candidate.createMany({ data: many });
    const bulk = await prisma.candidate.findMany({
      where: { vendorId: vendor, name: { startsWith: 'Deepa Bulk ' } },
      select: { id: true },
    });
    candidateIds.push(...bulk.map((b) => b.id));
    await prisma.submission.createMany({
      data: bulk.map((b) => ({
        candidateId: b.id,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED' as const,
      })),
    });
    const res = await get(
      c.boss,
      `/vendor-payouts/forecast?vendorId=${vendor}&pageSize=5`,
    ).expect(200);
    expect(res.body.total).toBe(502);
    expect(res.body.items).toHaveLength(5);
    expect(res.body.totals.count).toBe(502);
    expect(res.body.totals.unpricedCount).toBe(501);
    // 8% of a Rs 6,00,000 CTC; the five rows shown are the soonest.
    expect(res.body.totals.expectedPaise).toBe(4_800_000);
    expect(res.body.items[0].expectedPaise).toBeNull();
    expect(res.body.items[0].id).toBe(placement.id);
  });

  describe('steps that lose the race to a cancellation', () => {
    async function changeBehindPayoutLock(
      id: string,
      change: (tx: Prisma.TransactionClient) => Promise<unknown>,
      fire: () => PromiseLike<request.Response>,
    ): Promise<request.Response> {
      let response: Promise<request.Response> | undefined;
      await prisma.$transaction(
        async (tx) => {
          const [{ pid }] = await tx.$queryRaw<
            { pid: number }[]
          >`SELECT pg_backend_pid()::int AS pid`;
          await tx.$queryRaw`SELECT "id" FROM "vendor_payouts" WHERE "id" = ${id} FOR UPDATE`;
          response = Promise.resolve(fire());
          const deadline = Date.now() + 10_000;
          for (;;) {
            const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND ${pid} = ANY(pg_blocking_pids(pid))`;
            if (n > 0) break;
            if (Date.now() > deadline) throw new Error('Never waited on lock.');
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          await change(tx);
        },
        { timeout: 20_000 },
      );
      return response!;
    }
    const cancelIn = (id: string) => (tx: Prisma.TransactionClient) =>
      tx.vendorPayout.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledReason: 'Candidate never started.',
        },
      });

    it('an adjustment, an approval and a hold back that lose to a cancellation are 409 and change nothing', async () => {
      const adjusted = await payout();
      const lostAdjust = await changeBehindPayoutLock(
        adjusted.id,
        cancelIn(adjusted.id),
        () =>
          post(c.accounts, `/vendor-payouts/${adjusted.id}/adjust`, {
            amountPaise: 5_000,
            reason: 'Bonus.',
          }),
      );
      expect(lostAdjust.status).toBe(409);
      expect(
        await prisma.vendorPayoutAdjustment.count({
          where: { payoutId: adjusted.id },
        }),
      ).toBe(0);

      const approved = await payout();
      const lostApprove = await changeBehindPayoutLock(
        approved.id,
        cancelIn(approved.id),
        () =>
          post(c.boss, `/vendor-payouts/${approved.id}/hold`, {
            reason: 'Check.',
          }),
      );
      expect(lostApprove.status).toBe(409);
      expect(
        (
          await prisma.vendorPayout.findUniqueOrThrow({
            where: { id: approved.id },
          })
        ).heldAt,
      ).toBeNull();

      const held = await payout();
      const lostLiability = await changeBehindPayoutLock(
        held.id,
        cancelIn(held.id),
        () =>
          post(c.accounts, `/vendor-payouts/${held.id}/liabilities`, {
            reason: 'DROPOUT',
            droppedOn: addDays(TODAY, -1),
          }),
      );
      expect(lostLiability.status).toBe(409);
      expect(
        await prisma.vendorPayoutLiability.count({
          where: { payoutId: held.id },
        }),
      ).toBe(0);
    });

    it('approving a hold back after the payout was cancelled is 409 and leaves the hold back proposed', async () => {
      const p = await payout();
      const made = await post(
        c.accounts,
        `/vendor-payouts/${p.id}/liabilities`,
        {
          reason: 'DROPOUT',
          droppedOn: addDays(TODAY, -1),
        },
      ).expect(201);
      const res = await changeBehindPayoutLock(p.id, cancelIn(p.id), () =>
        post(c.boss, `/vendor-payouts/liabilities/${made.body.id}/approve`, {}),
      );
      expect(res.status).toBe(409);
      const after = await prisma.vendorPayoutLiability.findUniqueOrThrow({
        where: { id: made.body.id },
        select: { status: true },
      });
      expect(after.status).toBe('PROPOSED');
      expect(
        await prisma.vendorPayoutAdjustment.count({
          where: { payoutId: p.id },
        }),
      ).toBe(0);
    });
  });
});
