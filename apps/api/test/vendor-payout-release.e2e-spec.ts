import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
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
  async function payout(collected = 590_000): Promise<string> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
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
    });
    invoiceIds.push(invoiceId);
    if (collected > 0) {
      await createPaymentRow(prisma, {
        data: {
          invoiceId,
          amountPaise: collected,
          receivedOn: toDbDate(TODAY),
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
          agencyId: BOOTSTRAP_AGENCY_ID,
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
          agencyId: BOOTSTRAP_AGENCY_ID,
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
      (await pay(c.accounts, id, { amountPaise: 2_500_001, overrideReason: 'x' }))
        .status,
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
});
