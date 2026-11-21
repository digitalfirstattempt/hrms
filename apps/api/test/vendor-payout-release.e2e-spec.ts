import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { VendorPayoutNoticesService } from './../src/notifications/vendor-payout-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  createPaymentRow,
  sessionFor,
  userIds,
  deleteOwnAgency,
  useOwnAgency,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1711 (FLOW-046/047, D-2220 to D-2222): pay no more than the client's receipts release, per-receipt due days and
// the due notice.
const TODAY = indiaDay(new Date());

describe('Vendor payout release from receipts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let notices: VendorPayoutNoticesService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];
  const payoutIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;
  let vendorId: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const pay = (cookie: string, id: string, body: object = {}) =>
    post(cookie, `/vendor-payouts/${id}/pay`, {
      paidOn: TODAY,
      method: 'BANK_TRANSFER',
      ...body,
    });

  /**
   * A ₹50,000 flat payout whose agreement does not wait for the client (so it is eligible), on an invoice of
   * ₹11,800 of which `collected` paise were received today: half collected releases ₹25,000.
   */
  async function payout(
    collected = 590_000,
    receivedOn = TODAY,
  ): Promise<string> {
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
      select: { id: true, joiningId: true },
    });
    payoutIds.push(found.id);
    await prisma.vendorPayout.update({
      where: { id: found.id },
      data: { needsClientPaid: false },
    });
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId: found.joiningId,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    if (collected > 0) {
      await createPaymentRow(prisma, {
        data: {
          invoiceId,
          amountPaise: collected,
          receivedOn: toDbDate(receivedOn),
          method: 'BANK_TRANSFER',
          recordedById: accounts.id,
        },
      });
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { settledPaise: collected },
      });
    }
    return found.id;
  }

  const row = async (id: string) =>
    (
      await get(c.boss, `/vendor-payouts?vendorId=${vendorId}&pageSize=100`)
    ).body.items.find((p: { id: string }) => p.id === id);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
    agencyId = await useOwnAgency();
    notices = app.get(VendorPayoutNoticesService);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.accounts = await sessionFor(accounts);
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
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.payment.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.receipt.deleteMany({ where: { clientId } });
    await deleteInvoices(prisma, invoiceIds);
    const where = { payoutId: { in: payoutIds } };
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({ where: { vendorId } });
    const joinings = { submission: { candidateId: { in: candidateIds } } };
    await prisma.joiningChange.deleteMany({ where: { joining: joinings } });
    await prisma.joining.deleteMany({ where: joinings });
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

  it('a part payment above the released share is refused; the released share is paid and the rest waits', async () => {
    const id = await payout();
    expect(await row(id)).toMatchObject({
      eligibility: 'ELIGIBLE',
      releasedPaise: 2_500_000,
    });
    await post(c.manager, `/vendor-payouts/${id}/approve`).expect(200);
    const over = await pay(c.accounts, id, { amountPaise: 2_500_001 });
    expect(over.status).toBe(409);
    expect(over.body.message).toContain('₹25,000 is released so far');
    // Accounts can't go past it with a reason; only the Owner can.
    expect(
      (
        await pay(c.accounts, id, {
          amountPaise: 2_500_001,
          overrideReason: 'x',
        })
      ).status,
    ).toBe(403);
    // No amount: the released share, not all that is owed.
    const paid = await pay(c.accounts, id).expect(200);
    expect(paid.body).toMatchObject({
      status: 'DUE',
      paidPaise: 2_500_000,
      outstandingPaise: 2_500_000,
    });
    // Nothing more is released, so nothing more can be paid.
    expect((await pay(c.accounts, id, { amountPaise: 1 })).status).toBe(409);
    const ledger = await get(c.accounts, `/vendor-payouts/${id}/ledger`).expect(
      200,
    );
    expect(ledger.body.releases).toEqual([
      {
        receivedOn: TODAY,
        dueOn: addDays(TODAY, 7),
        releasedPaise: 2_500_000,
        cumulativePaise: 2_500_000,
      },
    ]);
  });

  it('nothing released means nothing to approve, unless the Owner gives a reason kept on the event', async () => {
    const id = await payout(0);
    const refused = await post(c.manager, `/vendor-payouts/${id}/approve`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('release nothing more');
    expect(
      (
        await post(c.manager, `/vendor-payouts/${id}/approve`, {
          overrideReason: 'Client confirmed.',
        })
      ).status,
    ).toBe(403);
    await post(c.boss, `/vendor-payouts/${id}/approve`, {
      overrideReason: 'Client confirmed.',
    }).expect(200);
    const event = await prisma.vendorPayoutEvent.findFirstOrThrow({
      where: { payoutId: id, kind: 'APPROVED' },
    });
    expect(event.note).toBe('Release override: Client confirmed.');
    await pay(c.boss, id, { overrideReason: 'Client confirmed.' }).expect(200);
    expect((await row(id)).status).toBe('PAID');
  });

  it('raises the due notice once per receipt to the Owner, Accounts and the vendor Manager, and not to others', async () => {
    const id = await payout();
    const key = `payout-due:${id}:${TODAY}`;
    const now = new Date();
    for (const person of [boss, accounts, manager, other, recruiter]) {
      await notices.raiseFor(person, now);
      // A second check later never writes a second notice.
      await notices.raiseFor(person, new Date(now.getTime() + 120_000));
    }
    const told = await prisma.notification.findMany({
      where: { documentKey: key },
      select: { userId: true, kind: true, message: true },
    });
    expect(told.map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id, manager.id].sort(),
    );
    expect(told.every((n) => n.kind === 'VENDOR_PAYOUT_DUE')).toBe(true);
    expect(told[0].message).toContain('₹25,000 of VPY-');
    // A held payout gives no notice.
    const held = await payout();
    await post(c.manager, `/vendor-payouts/${held}/hold`, {
      reason: 'Waiting for the client.',
    }).expect(200);
    await notices.raiseFor(boss, new Date(now.getTime() + 240_000));
    expect(
      await prisma.notification.count({
        where: { documentKey: `payout-due:${held}:${TODAY}` },
      }),
    ).toBe(0);
  });

  it('an approval tells the Owner and Accounts once, never the approver or another Manager (T-2064)', async () => {
    const id = await payout();
    const code = `VPY-${String((await prisma.vendorPayout.findUniqueOrThrow({ where: { id }, select: { code: true } })).code).padStart(4, '0')}`;
    await post(c.manager, `/vendor-payouts/${id}/approve`).expect(200);
    const told = await prisma.notification.findMany({
      where: {
        kind: 'VENDOR_PAYOUT_APPROVED',
        userId: {
          in: [boss.id, accounts.id, manager.id, other.id, recruiter.id],
        },
        message: { startsWith: `${code} ` },
      },
      select: { userId: true, message: true },
    });
    expect(told.map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id].sort(),
    );
    expect(told[0].message).toBe(
      `${code} to Deepa ${run} agency was approved and waits for payment: ₹50,000 owed.`,
    );
  });

  it('a receipt part unpaid after its due day gives one overdue notice and no due notice (T-2064)', async () => {
    const day = addDays(TODAY, -10);
    const id = await payout(590_000, day);
    const later = new Date(Date.now() + 600_000);
    await notices.raiseFor(accounts, later);
    await notices.raiseFor(accounts, new Date(later.getTime() + 120_000));
    const rows = await prisma.notification.findMany({
      where: { userId: accounts.id, documentKey: { contains: id } },
      select: { kind: true, documentKey: true },
    });
    expect(rows).toEqual([
      {
        kind: 'VENDOR_PAYOUT_OVERDUE',
        documentKey: `payout-overdue:${id}:${day}`,
      },
    ]);
  });

  it('the overdue notice reaches the Owner, Accounts and the vendor Manager, and not another Manager or a Recruiter (T-2311)', async () => {
    const day = addDays(TODAY, -12);
    const id = await payout(590_000, day);
    const key = `payout-overdue:${id}:${day}`;
    const later = new Date(Date.now() + 900_000);
    for (const person of [boss, accounts, manager, other, recruiter]) {
      await notices.raiseFor(person, later);
    }
    const told = await prisma.notification.findMany({
      where: { documentKey: key },
      select: { userId: true, kind: true },
    });
    expect(told.map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id, manager.id].sort(),
    );
    expect(told.every((n) => n.kind === 'VENDOR_PAYOUT_OVERDUE')).toBe(true);
  });

  it('the overview counts pending approval, due, overdue and released payouts, and the bucket filter lists the same rows within each role scope (T-2311)', async () => {
    const pending = await payout();
    const overdue = await payout();
    await prisma.vendorPayout.update({
      where: { id: overdue },
      data: { dueOn: toDbDate(addDays(TODAY, -3)) },
    });
    const due = await payout();
    await prisma.vendorPayout.update({
      where: { id: due },
      data: { dueOn: toDbDate(addDays(TODAY, 5)) },
    });
    // Fully collected releases the whole payout, so approving and paying it makes it PAID.
    const released = await payout(1_180_000);
    await post(c.manager, `/vendor-payouts/${released}/approve`).expect(200);
    await pay(c.boss, released).expect(200);
    const count = async (cookie: string, bucket: string) =>
      (
        await get(
          cookie,
          `/vendor-payouts?vendorId=${vendorId}&bucket=${bucket}&pageSize=100`,
        ).expect(200)
      ).body;
    for (const cookie of [c.boss, c.accounts, c.manager]) {
      const overview = (await get(cookie, '/payments/overview').expect(200))
        .body;
      for (const [field, bucket, mine] of [
        ['payoutPendingApprovalCount', 'PENDING_APPROVAL', pending],
        ['payoutDueCount', 'DUE', due],
        ['payoutOverdueCount', 'OVERDUE', overdue],
        ['payoutReleasedCount', 'RELEASED', released],
      ] as const) {
        const listed = await count(cookie, bucket);
        expect(listed.items.map((p: { id: string }) => p.id)).toContain(mine);
        // This agency holds only this spec's payouts, so the card's count is the list's total.
        expect(overview[field]).toBe(listed.total);
      }
    }
    expect(
      (await count(c.boss, 'OVERDUE')).items.map((p: { id: string }) => p.id),
    ).not.toContain(due);
    // Another Manager owns no vendor here, so sees no payout and a zero card; a Recruiter has no access.
    const otherCookie = await sessionFor(other);
    const none = (await get(otherCookie, '/payments/overview').expect(200))
      .body;
    expect(none.payoutPendingApprovalCount).toBe(0);
    expect(none.payoutDueCount).toBe(0);
    expect(none.payoutOverdueCount).toBe(0);
    expect(none.payoutReleasedCount).toBe(0);
    await get(otherCookie, '/vendor-payouts?bucket=DUE').expect(200);
    await get(await sessionFor(recruiter), '/payments/overview').expect(403);
    await get(c.boss, '/vendor-payouts?bucket=NOPE').expect(400);
  });
});
