import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  PASSWORD,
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

// T-1083 (F-118, D-510): the approved replacement liability in the vendor portal and on the statement CSV.
const TODAY = indiaDay(new Date());

describe('Vendor portal payout liability (e2e)', () => {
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
  async function payout(forVendor = vendorId): Promise<PayoutBody> {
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
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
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

  /** A vendor with a portal login, signed in: its `fa_vendor_session` cookie. */
  const cookies = new Map<string, string>();
  async function vendorCookie(id: string) {
    const known = cookies.get(id);
    if (known) return known;
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${id}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    cookies.set(id, cookie);
    return cookie;
  }

  type PortalLiability = {
    reason: string;
    reasonLabel: string;
    droppedOn: string;
    amountPaise: number;
    heldBackPaise: number;
    clawbackOpenPaise: number;
    recoveredOn: string | null;
  };
  const portal = async (cookie: string) =>
    (await get(cookie, '/vendor-portal/payouts?pageSize=100').expect(200))
      .body as {
      items: { id: string; liability: PortalLiability | null }[];
    };

  const INTERNAL_NOTE = `Internal: poached by a rival, ${randomUUID()}`;
  const DECISION_NOTE = `Internal decision text ${randomUUID()}`;

  let otherVendorId: string;

  it('shows the vendor the reason and amount of an approved liability, with no staff name or note', async () => {
    const p = await payout();
    const cookie = await vendorCookie(vendorId);
    const made = await record(c.accounts, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
      note: INTERNAL_NOTE,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;

    // Proposed: not decided, so the vendor is told nothing yet.
    expect(
      (await portal(cookie)).items.find((i) => i.id === p.id)?.liability,
    ).toBeNull();

    await post(c.manager, `/vendor-payouts/liabilities/${id}/approve`, {
      note: DECISION_NOTE,
    }).expect(200);

    const res = await portal(cookie);
    const row = res.items.find((i) => i.id === p.id)!;
    expect(row.liability).toEqual({
      reason: 'DROPOUT',
      reasonLabel: 'Candidate dropped out',
      droppedOn: '2026-11-04',
      amountPaise: 4_944_444,
      heldBackPaise: 4_944_444,
      clawbackPaise: 0,
      clawbackOpenPaise: 0,
      recoveredOn: null,
    });
    // The payout still shows the adjusted amount the vendor already saw.
    expect(row).toMatchObject({ amountPaise: 5_000_000 });
    const text = JSON.stringify(res);
    for (const secret of [
      INTERNAL_NOTE,
      DECISION_NOTE,
      manager.id,
      accounts.id,
      boss.id,
      manager.email,
      accounts.email,
      'recordedBy',
      'decidedBy',
      'decisionNote',
    ]) {
      expect(text).not.toContain(secret);
    }

    // Staff views are unchanged: the note and the people stay on the staff ledger.
    const ledger = await get(c.accounts, `/vendor-payouts/${p.id}/ledger`);
    expect(ledger.body.liabilities[0]).toMatchObject({
      status: 'APPROVED',
      note: INTERNAL_NOTE,
      decisionNote: DECISION_NOTE,
      recordedBy: { id: accounts.id },
      decidedBy: { id: manager.id },
    });
  });

  it('a claw-back shows as to refund, then as refunded once recovered', async () => {
    const p = await payout();
    const cookie = await vendorCookie(vendorId);
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'REPLACED',
      droppedOn: '2026-11-05',
      note: INTERNAL_NOTE,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.id as string;
    await post(c.boss, `/vendor-payouts/liabilities/${id}/approve`).expect(200);

    expect(
      (await portal(cookie)).items.find((i) => i.id === p.id)?.liability,
    ).toMatchObject({
      reason: 'REPLACED',
      reasonLabel: 'Placement replaced',
      amountPaise: 5_000_000,
      heldBackPaise: 0,
      clawbackPaise: 5_000_000,
      clawbackOpenPaise: 5_000_000,
      recoveredOn: null,
    });

    await post(c.accounts, `/vendor-payouts/liabilities/${id}/recover`, {
      note: INTERNAL_NOTE,
    }).expect(200);
    const after = (await portal(cookie)).items.find((i) => i.id === p.id)!;
    expect(after.liability).toMatchObject({
      clawbackPaise: 5_000_000,
      clawbackOpenPaise: 0,
      recoveredOn: TODAY,
    });
    expect(JSON.stringify(after)).not.toContain(INTERNAL_NOTE);
  });

  it('another vendor sees none of it, and a rejected liability is never shown', async () => {
    otherVendorId = (
      await prisma.vendor.create({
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
      })
    ).id;
    vendorIds.push(otherVendorId);
    const otherCookie = await vendorCookie(otherVendorId);
    const mine = await vendorCookie(vendorId);

    // The other vendor has its own payout with its own approved liability (REPLACED, the whole payout).
    const theirs = await payout(otherVendorId);
    const theirLiability = await record(c.boss, theirs.id, {
      reason: 'REPLACED',
      droppedOn: '2026-11-06',
      note: INTERNAL_NOTE,
    });
    expect(theirLiability.status).toBe(201);
    await post(
      c.boss,
      `/vendor-payouts/liabilities/${theirLiability.body.id}/approve`,
    ).expect(200);
    const mineBefore = await portal(mine);
    const theirList = await portal(otherCookie);
    expect(theirList.items.map((i) => i.id)).toEqual([theirs.id]);
    expect(theirList.items[0].liability).toMatchObject({
      reason: 'REPLACED',
      amountPaise: 5_000_000,
    });
    // None of vendor A's payouts, nor any liability of A's (DROPOUT), reaches B ...
    expect(
      theirList.items.some((i) => mineBefore.items.some((m) => m.id === i.id)),
    ).toBe(false);
    expect(JSON.stringify(theirList)).not.toContain('Candidate dropped out');
    // ... and B's payout and liability do not reach A.
    expect(mineBefore.items.some((i) => i.id === theirs.id)).toBe(false);

    const p = await payout();
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-04',
    });
    await post(c.boss, `/vendor-payouts/liabilities/${made.body.id}/reject`, {
      note: 'Not agreed.',
    }).expect(200);
    expect(
      (await portal(mine)).items.find((i) => i.id === p.id)?.liability,
    ).toBeNull();
  });

  it('the statement CSV carries the vendor-safe reason, never the internal note', async () => {
    const p = await payout();
    expect((await pay(c.accounts, p.id)).status).toBe(200);
    const made = await record(c.boss, p.id, {
      reason: 'DROPOUT',
      droppedOn: '2026-11-05',
      note: INTERNAL_NOTE,
    });
    await post(
      c.boss,
      `/vendor-payouts/liabilities/${made.body.id}/approve`,
    ).expect(200);

    const page = (
      await get(c.accounts, `/vendors/${vendorId}/statement?pageSize=100`)
    ).body;
    const code = (
      await prisma.vendorPayout.findUniqueOrThrow({
        where: { id: p.id },
        select: { code: true },
      })
    ).code;
    const line = (page.items ?? page.lines).find(
      (l: { kind: string; code: number }) =>
        l.kind === 'LIABILITY' && l.code === code,
    );
    expect(line.detail).toBe('Candidate dropped out');

    const csv = await get(c.accounts, `/vendors/${vendorId}/statement/export`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Candidate dropped out');
    expect(csv.text).not.toContain(INTERNAL_NOTE);
  });

  it('is closed to a staff session and to no session', async () => {
    expect((await get(c.boss, '/vendor-portal/payouts')).status).toBe(401);
    expect((await http().get('/api/v1/vendor-portal/payouts')).status).toBe(
      401,
    );
  });
});
