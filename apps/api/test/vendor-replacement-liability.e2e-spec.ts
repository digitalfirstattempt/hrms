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
  liability: { id: string; status: string; clawbackOpenPaise: number } | null;
  paidOn: string | null;
  tdsPaise: number | null;
  reference: string | null;
};

// T-851 (F-118, D-351 to D-353): replacement liability on a vendor payout.
const TODAY = indiaDay(new Date());

describe('Vendor replacement liability (e2e)', () => {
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

  it('a dropout on a payout still due is held back pro rata, and the payout stays consistent', async () => {
    const p = await payout();
    const body = {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
      note: 'Left after a day.',
    };
    // Only the Owner and Accounts record; a Manager, TL and an outsider do not.
    expect((await record(c.manager, p.id, body)).status).toBe(403);
    expect((await record(c.tl, p.id, body)).status).toBe(403);
    const made = await record(c.accounts, p.id, body);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    // 5,000,000 x 89 / 90 days not served, half up.
    expect(made.body).toMatchObject({
      status: 'PROPOSED',
      rule: 'PRO_RATA',
      daysServed: 1,
      periodDays: 90,
      amountPaise: 4_944_444,
      reducedPaise: null,
    });
    // Nothing moves until it is approved, and a second one is refused while this one is live.
    expect((await reread(p.id)).adjustmentPaise).toBe(0);
    expect((await record(c.boss, p.id, body)).status).toBe(409);
    expect((await reread(p.id)).liability).toMatchObject({
      status: 'PROPOSED',
    });

    const id = made.body.id as string;
    expect(
      (await post(c.accounts, `/vendor-payouts/liabilities/${id}/approve`))
        .status,
    ).toBe(403);
    expect(
      (await post(c.other, `/vendor-payouts/liabilities/${id}/approve`)).status,
    ).toBe(404);
    const approved = await post(
      c.manager,
      `/vendor-payouts/liabilities/${id}/approve`,
      { note: 'Agreed.' },
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      reducedPaise: 4_944_444,
      clawbackPaise: 0,
      decidedBy: { id: manager.id },
    });
    expect(
      (await post(c.manager, `/vendor-payouts/liabilities/${id}/approve`))
        .status,
    ).toBe(409);
    expect(await reread(p.id)).toMatchObject({
      status: 'DUE',
      adjustmentPaise: -4_944_444,
      outstandingPaise: 55_556,
    });
    await expectConsistent(p.id);
    const ledger = await get(c.accounts, `/vendor-payouts/${p.id}/ledger`);
    expect(ledger.body.liabilities).toHaveLength(1);
    expect(ledger.body.adjustments[0]).toMatchObject({
      amountPaise: -4_944_444,
    });
    const events = await prisma.vendorPayoutEvent.findMany({
      where: { payoutId: p.id },
      select: { kind: true },
    });
    expect(events.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['LIABILITY_RECORDED', 'LIABILITY_APPROVED']),
    );
  });

  it('a dropout after the payout was paid is a claw-back to recover, shown on the statement', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.amountPaise).toBe(4_888_889);
    const id = made.body.id as string;
    // The Owner may decide what they recorded; the payout is not touched except for the claw-back record.
    const approved = await post(
      c.boss,
      `/vendor-payouts/liabilities/${id}/approve`,
    );
    expect(approved.body).toMatchObject({
      reducedPaise: 0,
      clawbackPaise: 4_888_889,
      remainingPaise: 4_888_889,
      offsets: [],
    });
    expect(await reread(p.id)).toMatchObject({
      status: 'PAID',
      adjustmentPaise: 0,
      liability: { status: 'APPROVED', clawbackOpenPaise: 4_888_889 },
    });
    await expectConsistent(p.id);

    const statement = async () =>
      (await get(c.accounts, `/vendors/${vendorId}/statement?pageSize=100`))
        .body;
    const before = await statement();
    const lines = (before.items ?? before.lines) as {
      kind: string;
      amountPaise: number | null;
      code: number;
    }[];
    const row = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: p.id },
      select: { code: true },
    });
    expect(
      lines.find((l) => l.kind === 'LIABILITY' && l.code === row.code)
        ?.amountPaise,
    ).toBe(-4_888_889);

    expect(
      (await post(c.manager, `/vendor-payouts/liabilities/${id}/recover`))
        .status,
    ).toBe(403);
    const recovered = await post(
      c.accounts,
      `/vendor-payouts/liabilities/${id}/recover`,
      { note: 'Refund received.' },
    );
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
    expect(recovered.body.recoveredBy).toMatchObject({ id: accounts.id });
    expect(
      (await post(c.accounts, `/vendor-payouts/liabilities/${id}/recover`))
        .status,
    ).toBe(409);
    expect((await reread(p.id)).liability?.clawbackOpenPaise).toBe(0);
    const after = await statement();
    const afterLines = (after.items ?? after.lines) as {
      kind: string;
      amountPaise: number | null;
      code: number;
    }[];
    expect(
      afterLines.find((l) => l.kind === 'RECOVERY' && l.code === row.code)
        ?.amountPaise,
    ).toBe(4_888_889);
  });

  it('a replacement on a part-paid payout holds back the unpaid part, takes back nothing extra and settles it', async () => {
    const p = await payout();
    expect(
      (await pay(c.accounts, p.id, { amountPaise: 2_000_000 })).status,
    ).toBe(200);
    const made = await record(c.accounts, p.id, {
      reason: 'REPLACED',
      droppedOn: '2026-11-04',
    });
    expect(made.body).toMatchObject({ rule: 'FULL', amountPaise: 5_000_000 });
    const approved = await post(
      c.boss,
      `/vendor-payouts/liabilities/${made.body.id}/approve`,
    );
    expect(approved.body).toMatchObject({
      reducedPaise: 3_000_000,
      clawbackPaise: 2_000_000,
    });
    // Owed is now what was paid, so the payout is paid in full and the invariants hold.
    expect(await reread(p.id)).toMatchObject({
      status: 'PAID',
      paidPaise: 2_000_000,
      adjustmentPaise: -3_000_000,
    });
    await expectConsistent(p.id);
  });

  it('a payout with nothing paid and nothing left owing is cancelled', async () => {
    const p = await payout();
    const made = await record(c.boss, p.id, {
      reason: 'REPLACED',
      droppedOn: '2026-11-04',
    });
    await post(
      c.manager,
      `/vendor-payouts/liabilities/${made.body.id}/approve`,
    ).expect(200);
    expect(await reread(p.id)).toMatchObject({
      status: 'CANCELLED',
      outstandingPaise: 0,
    });
    await expectConsistent(p.id);
  });

  it('a rejection needs a reason, leaves the payout alone and lets another liability be recorded', async () => {
    const p = await payout();
    const made = await record(c.accounts, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
    });
    const id = made.body.id as string;
    expect(
      (await post(c.manager, `/vendor-payouts/liabilities/${id}/reject`, {}))
        .status,
    ).toBe(400);
    expect(
      (
        await post(c.accounts, `/vendor-payouts/liabilities/${id}/reject`, {
          note: 'x',
        })
      ).status,
    ).toBe(403);
    const rejected = await post(
      c.manager,
      `/vendor-payouts/liabilities/${id}/reject`,
      { note: 'Candidate was moved to another client.' },
    );
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Candidate was moved to another client.',
    });
    expect(await reread(p.id)).toMatchObject({
      adjustmentPaise: 0,
      liability: null,
    });
    expect(
      (await post(c.manager, `/vendor-payouts/liabilities/${id}/approve`))
        .status,
    ).toBe(409);
    expect(
      (
        await record(c.accounts, p.id, {
          reason: 'DROPOUT',
          droppedOn: '2026-11-05',
        })
      ).status,
    ).toBe(201);
  });

  it('editing the vendor or agreement replacement days after the raise leaves the window and amount unchanged', async () => {
    const p = await payout();
    const agreements = await prisma.vendorCommercialAgreement.findMany({
      where: { vendorId },
      select: { id: true, replacementDays: true },
    });
    await prisma.vendor.update({
      where: { id: vendorId },
      data: { replacementDays: 2 },
    });
    await prisma.vendorCommercialAgreement.updateMany({
      where: { vendorId },
      data: { replacementDays: 2 },
    });
    try {
      expect(
        (
          await record(c.boss, p.id, {
            reason: 'DROPOUT',
            droppedOn: '2026-11-05',
          })
        ).status,
      ).toBe(201);
      const made = await get(
        c.boss,
        `/vendor-payouts?vendorId=${vendorId}&pageSize=100`,
      );
      const row = (made.body.items as PayoutBody[]).find((x) => x.id === p.id)!;
      expect(row.liability).not.toBeNull();
      const live = await prisma.vendorPayoutLiability.findFirstOrThrow({
        where: { payoutId: p.id },
        select: { amountPaise: true, periodDays: true, daysServed: true },
      });
      // 90-day window it was raised on, not the 2 days now on the vendor: 5,000,000 x 88 / 90.
      expect(live).toEqual({
        amountPaise: 4_888_889,
        periodDays: 90,
        daysServed: 2,
      });
    } finally {
      await prisma.vendor.update({
        where: { id: vendorId },
        data: { replacementDays: 90 },
      });
      for (const a of agreements) {
        await prisma.vendorCommercialAgreement.update({
          where: { id: a.id },
          data: { replacementDays: a.replacementDays },
        });
      }
    }
  });

  it('a joining date edit after the payout is paid leaves the liability amount unchanged', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const joining = await prisma.joining.findFirstOrThrow({
      where: { vendorPayouts: { some: { id: p.id } } },
      select: { id: true },
    });
    await http()
      .patch(`/api/v1/joinings/${joining.id}`)
      .set('Cookie', c.boss)
      .set('X-Requested-With', 'fetch')
      .send({ joiningDate: '2026-11-04' })
      .expect(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    // One day served of the same 90-day period: 5,000,000 x 89 / 90, as before the edit.
    expect(made.body).toMatchObject({
      daysServed: 1,
      periodDays: 90,
      amountPaise: 4_944_444,
    });
  });

  it("a payout raised on a job with its own replacementDays is pro-rated on the job's window and refused after it (T-2308, D-22308)", async () => {
    const jd = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Deepa ${run} JD days`,
          createdById: manager.id,
          replacementDays: 30,
        },
        select: { id: true },
      })
    ).id;
    const usual = requirementId;
    requirementId = jd;
    let p: PayoutBody;
    try {
      p = await payout();
    } finally {
      requirementId = usual;
    }
    expect(
      (
        await record(c.boss, p.id, {
          reason: 'DROPOUT',
          droppedOn: '2026-12-04',
        })
      ).status,
    ).toBe(400); // the job's 30 days ended on 2026-12-03, not the vendor's 90
    expect(
      (
        await record(c.boss, p.id, {
          reason: 'DROPOUT',
          droppedOn: '2026-11-05',
        })
      ).status,
    ).toBe(201);
    const live = await prisma.vendorPayoutLiability.findFirstOrThrow({
      where: { payoutId: p.id },
      select: { amountPaise: true, periodDays: true, daysServed: true },
    });
    // 5,000,000 x 28 / 30.
    expect(live).toEqual({
      amountPaise: 4_666_667,
      periodDays: 30,
      daysServed: 2,
    });
  });

  it('refuses a day outside the placement, and a vendor with no replacement period', async () => {
    const p = await payout();
    const bad = (body: object) =>
      record(c.boss, p.id, { reason: 'DROPOUT', ...body });
    expect((await bad({ droppedOn: '2026-11-02' })).status).toBe(400); // before the joining
    expect((await bad({ droppedOn: '2999-01-01' })).status).toBe(400); // future
    expect((await bad({ droppedOn: 'soon' })).status).toBe(400);
    expect(
      (await record(c.boss, p.id, { reason: 'LEFT', droppedOn: '2026-11-04' }))
        .status,
    ).toBe(400);
    expect(
      (
        await record(c.boss, p.id, {
          reason: 'DROPOUT',
          droppedOn: '2026-11-04',
          amountPaise: 1,
        })
      ).status,
    ).toBe(400); // amount is never sent
    await prisma.vendorPayout.update({
      where: { id: p.id },
      data: { replacementEndsOn: new Date('2026-11-04T00:00:00.000Z') },
    });
    expect((await bad({ droppedOn: '2026-11-05' })).status).toBe(400); // period ended on 2026-11-04
    await prisma.vendorPayout.update({
      where: { id: p.id },
      data: { replacementEndsOn: null },
    });
    expect((await bad({ droppedOn: '2026-11-04' })).status).toBe(400);
    await prisma.vendorPayout.update({
      where: { id: p.id },
      data: { replacementEndsOn: new Date('2027-01-31T00:00:00.000Z') },
    });
    expect((await get(c.tl, `/vendor-payouts/${p.id}/ledger`)).status).toBe(
      403,
    );
  });

  it('an adjustment between record and approve shrinks the liability to what is owed, never a phantom claw-back', async () => {
    const p = await payout();
    const made = await record(c.boss, p.id, {
      reason: 'REPLACED',
      droppedOn: '2026-11-04',
    });
    expect(made.body.amountPaise).toBe(5_000_000);
    await post(c.accounts, `/vendor-payouts/${p.id}/adjust`, {
      amountPaise: -3_000_000,
      reason: 'Held back.',
    }).expect(200);
    const approved = await post(
      c.manager,
      `/vendor-payouts/liabilities/${made.body.id}/approve`,
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({
      amountPaise: 2_000_000,
      reducedPaise: 2_000_000,
      clawbackPaise: 0,
    });
    expect(await reread(p.id)).toMatchObject({
      status: 'CANCELLED',
      outstandingPaise: 0,
    });
    await expectConsistent(p.id);
  });

  it('a payment cannot be reversed while a claw-back is open on the payout', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
    });
    await post(
      c.boss,
      `/vendor-payouts/liabilities/${made.body.id}/approve`,
    ).expect(200);
    const refused = await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Wrong account.',
    });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('claw-back');
    expect((await reread(p.id)).status).toBe('PAID');
    await post(
      c.accounts,
      `/vendor-payouts/liabilities/${made.body.id}/recover`,
    ).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/reverse`, {
      reason: 'Wrong account.',
    }).expect(200);
    await expectConsistent(p.id);
  });
});
