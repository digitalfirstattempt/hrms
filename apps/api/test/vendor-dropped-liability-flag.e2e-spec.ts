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

type Row = {
  id: string;
  status: string;
  liabilityToRecord: boolean;
  droppedInPeriodOn: string | null;
  heldAt: string | null;
};

// T-1081 (F-118, D-926): a drop inside the replacement period flags the payout and the dashboard.
const TODAY = indiaDay(new Date());

describe('Vendor dropped-in-period liability flag (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let vendorId: string;
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function placed(): Promise<{ submissionId: string; payoutId: string }> {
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
    const payout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId: submission.id } },
      select: { id: true },
    });
    return { submissionId: submission.id, payoutId: payout.id };
  }

  /** Pays the payout in full (the period is lifted for the payment, then put back, as the liability spec does). */
  async function payInFull(id: string) {
    const before = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id },
      select: { replacementEndsOn: true },
    });
    await prisma.vendorPayout.update({
      where: { id },
      data: { replacementEndsOn: null },
    });
    try {
      const res = await payAfterApproval(prisma, boss.id, (ck, i, b) =>
        post(ck, `/vendor-payouts/${i}/pay`, {
          paidOn: TODAY,
          method: 'BANK_TRANSFER',
          ...b,
        }),
      )(c.boss, id);
      expect(res.status).toBe(200);
    } finally {
      await prisma.vendorPayout.update({
        where: { id },
        data: { replacementEndsOn: before.replacementEndsOn },
      });
    }
  }

  const rowOf = async (id: string): Promise<Row> =>
    (
      (await get(c.boss, `/vendor-payouts?vendorId=${vendorId}&pageSize=100`))
        .body.items as Row[]
    ).find((p) => p.id === id)!;

  const flaggedTotal = async (cookie: string) =>
    (await get(cookie, '/vendor-payouts?liabilityToRecord=true&pageSize=1'))
      .body.total as number;
  const alertCount = async (cookie: string) =>
    (
      (await get(cookie, '/dashboard')).body.alerts as {
        kind: string;
        count: number;
      }[]
    ).find((a) => a.kind === 'VENDOR_LIABILITIES_TO_RECORD')?.count;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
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
        data: { clientId, title: `Telecaller ${run}`, createdById: manager.id },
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
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId } };
    await prisma.vendorPayoutLiability.deleteMany({ where });
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutAdjustment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({ where: { vendorId } });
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
    await prisma.vendor.deleteMany({ where: { id: vendorId } });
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

  it('a drop inside the period flags the paid payout; the alert equals the list; recording a liability clears it', async () => {
    const before = await flaggedTotal(c.boss);
    const { submissionId, payoutId } = await placed();
    await payInFull(payoutId);
    expect((await rowOf(payoutId)).liabilityToRecord).toBe(false);

    await post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    const flagged = await rowOf(payoutId);
    expect(flagged.liabilityToRecord).toBe(true);
    expect(flagged.droppedInPeriodOn).toBe(TODAY);

    expect(await flaggedTotal(c.boss)).toBe(before + 1);
    expect(await alertCount(c.boss)).toBe(await flaggedTotal(c.boss));
    expect(await alertCount(c.accounts)).toBe(await flaggedTotal(c.accounts));
    // Manager and TL are not asked to record it.
    expect(await alertCount(c.manager)).toBeUndefined();
    expect(await alertCount(c.tl)).toBeUndefined();

    await post(c.accounts, `/vendor-payouts/${payoutId}/liabilities`, {
      reason: 'DROPOUT',
      droppedOn: TODAY,
    }).expect(201);
    expect((await rowOf(payoutId)).liabilityToRecord).toBe(false);
    expect(await flaggedTotal(c.boss)).toBe(before);
    expect(await alertCount(c.boss)).toBe(before);
  });

  it('an unpaid payout is held by the drop and never flagged; moving back to Joined clears a flag', async () => {
    const a = await placed();
    await post(c.boss, `/submissions/${a.submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    const cancelled = await rowOf(a.payoutId);
    expect(cancelled.status).toBe('DUE');
    expect(cancelled.heldAt).not.toBeNull();
    expect(cancelled.liabilityToRecord).toBe(false);

    const b = await placed();
    await payInFull(b.payoutId);
    await post(c.boss, `/submissions/${b.submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    expect((await rowOf(b.payoutId)).liabilityToRecord).toBe(true);
    await post(c.boss, `/submissions/${b.submissionId}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const back = await rowOf(b.payoutId);
    expect(back.liabilityToRecord).toBe(false);
    expect(back.droppedInPeriodOn).toBeNull();
  });

  it('a rejected liability ends the flag on the row, the list filter and the alert alike', async () => {
    const before = await flaggedTotal(c.boss);
    const { submissionId, payoutId } = await placed();
    await payInFull(payoutId);
    await post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    expect((await rowOf(payoutId)).liabilityToRecord).toBe(true);
    expect(await flaggedTotal(c.boss)).toBe(before + 1);

    const made = await post(
      c.accounts,
      `/vendor-payouts/${payoutId}/liabilities`,
      {
        reason: 'DROPOUT',
        droppedOn: TODAY,
      },
    ).expect(201);
    await post(c.boss, `/vendor-payouts/liabilities/${made.body.id}/reject`, {
      note: 'Not agreed.',
    }).expect(200);

    expect((await rowOf(payoutId)).liabilityToRecord).toBe(false);
    expect(await flaggedTotal(c.boss)).toBe(before);
    expect(await alertCount(c.boss)).toBe(await flaggedTotal(c.boss));
  });

  it('a drop after the period is not flagged', async () => {
    const { submissionId, payoutId } = await placed();
    await payInFull(payoutId);
    await prisma.vendorPayout.update({
      where: { id: payoutId },
      data: { replacementEndsOn: new Date('2026-11-05T00:00:00.000Z') },
    });
    await post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);
    expect((await rowOf(payoutId)).liabilityToRecord).toBe(false);
  });
});
