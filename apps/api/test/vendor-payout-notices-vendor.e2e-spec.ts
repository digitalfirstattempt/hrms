import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  sentenceDay,
  toDbDate,
} from './../src/common/date-only.js';
import { ReplacementNoticeRunner } from './../src/notifications/replacement-notice-runner.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { vendorPayoutCode } from './../src/vendor-payouts/payout-liability.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  PASSWORD,
  bootApp,
  createDeepa,
  createPaymentRow,
  deleteOwnAgency,
  sessionFor,
  testPasswordHash,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-2342 (D-22342): the vendor's own payout reminder (VENDOR_PORTAL_PAYOUT_DUE, once per payout and receipt day, from its
// due day on, never before) from the
// hourly runner, which also writes the staff due notices with nobody opening the bell, and the vendor's paid notice
// (VENDOR_PORTAL_PAYOUT_PAID, one per payment). Main login only; never the client or a staff note. Serial
// (vitest.config.e2e.ts): the runner sweeps every agency's payouts.
const TODAY = indiaDay(new Date());

describe('Vendor payout due and paid notices to the vendor (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: ReplacementNoticeRunner;
  let agencyId: string;
  const started = new Date();
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];
  const payoutIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;
  let vendorId: string;

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function vendorLogin(email: string): Promise<string> {
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (login.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  /** A ₹50,000 flat payout on a ₹11,800 invoice half collected on `receivedOn`: ₹25,000 released, due 7 days later. */
  async function payout(
    receivedOn: string = TODAY,
  ): Promise<{ id: string; code: number; name: string }> {
    const name = `Deepa ${run} ${randomUUID().slice(0, 6)}`;
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name,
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
      select: { id: true, code: true, joiningId: true },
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
    await createPaymentRow(prisma, {
      data: {
        invoiceId,
        amountPaise: 590_000,
        receivedOn: toDbDate(receivedOn),
        method: 'BANK_TRANSFER',
        recordedById: accounts.id,
      },
    });
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { settledPaise: 590_000 },
    });
    return { id: found.id, code: found.code, name };
  }

  const vendorNotices = (kind: string) =>
    prisma.vendorNotification.findMany({
      where: { vendorId, kind: kind as 'VENDOR_PORTAL_PAYOUT_DUE' },
      select: { documentKey: true, message: true },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    runner = app.get(ReplacementNoticeRunner);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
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
    const passwordHash = await testPasswordHash();
    const email = `deepa.payout.${randomUUID()}@agency.test`;
    const seatEmail = `deepa.payout.seat.${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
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
        logins: {
          create: {
            email,
            passwordHash,
            isMain: true,
            createdById: manager.id,
          },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorId = vendor.id;
    await prisma.vendorUser.create({
      data: {
        vendorId,
        email: seatEmail,
        passwordHash,
        isMain: false,
        name: 'Deepa Seat',
        createdByVendorUserId: vendor.logins[0].id,
      },
    });
    c.vendor = await vendorLogin(email);
    c.seat = await vendorLogin(seatEmail);
  });

  afterAll(async () => {
    // The runner swept every agency: remove what it wrote since this file started.
    await prisma.vendorNotification.deleteMany({
      where: {
        OR: [
          { vendorId },
          { kind: 'VENDOR_PORTAL_PAYOUT_DUE', createdAt: { gte: started } },
        ],
      },
    });
    await prisma.notification.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          {
            kind: { in: ['VENDOR_PAYOUT_DUE', 'VENDOR_PAYOUT_OVERDUE'] },
            createdAt: { gte: started },
          },
        ],
      },
    });
    await prisma.notificationEmail.deleteMany({ where: { agencyId } });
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
    await prisma.vendorUser.deleteMany({ where: { vendorId, isMain: false } });
    await prisma.vendorUser.deleteMany({ where: { vendorId } });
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

  it('the runner tick writes no vendor reminder before the due day, one on it, and a repeat tick writes none', async () => {
    // Collected today: due in 7 days. Staff hear of it now; the vendor not yet.
    const early = await payout();
    await runner.tick();
    expect(await vendorNotices('VENDOR_PORTAL_PAYOUT_DUE')).toEqual([]);
    const staff = await prisma.notification.findMany({
      where: { documentKey: `payout-due:${early.id}:${TODAY}` },
      select: { userId: true },
    });
    expect(staff.map((n) => n.userId).sort()).toEqual(
      [boss.id, manager.id, accounts.id].sort(),
    );
    // Collected 7 days ago: due today. The vendor is told on the due day.
    const paidOn = addDays(TODAY, -7);
    const p = await payout(paidOn);
    await runner.tick();
    const due = await vendorNotices('VENDOR_PORTAL_PAYOUT_DUE');
    expect(due).toEqual([
      {
        documentKey: `vendor-payout-due:${p.id}:${paidOn}`,
        message: `A payout of ₹25,000 for ${p.name} (${vendorPayoutCode(p.code)}) is due: its due day is ${sentenceDay(TODAY)}.`,
      },
    ]);
    expect(due[0].message).not.toContain('Textiles');
    await runner.tick();
    expect(await vendorNotices('VENDOR_PORTAL_PAYOUT_DUE')).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { documentKey: `payout-due:${early.id}:${TODAY}` },
      }),
    ).toBe(3);
  });

  it('a part already past its due day when first seen still gets one reminder', async () => {
    const paidOn = addDays(TODAY, -10);
    const p = await payout(paidOn);
    await runner.tick();
    const late = (await vendorNotices('VENDOR_PORTAL_PAYOUT_DUE')).filter(
      (n) => n.documentKey === `vendor-payout-due:${p.id}:${paidOn}`,
    );
    expect(late).toEqual([
      {
        documentKey: `vendor-payout-due:${p.id}:${paidOn}`,
        message: `A payout of ₹25,000 for ${p.name} (${vendorPayoutCode(p.code)}) is due: its due day is ${sentenceDay(addDays(paidOn, 7))}.`,
      },
    ]);
  });

  it('the main login reads the reminder; a recruiter seat gets nothing', async () => {
    const list = await http()
      .get('/api/v1/vendor-portal/notifications')
      .set('Cookie', c.vendor)
      .expect(200);
    expect(list.body.items.map((n: { kind: string }) => n.kind)).toContain(
      'VENDOR_PORTAL_PAYOUT_DUE',
    );
    await http()
      .get('/api/v1/vendor-portal/notifications')
      .set('Cookie', c.seat)
      .expect(403);
  });

  it('each payment writes one paid notice with its amount and day, never the reference or an override note', async () => {
    const p = await payout();
    await post(c.manager, `/vendor-payouts/${p.id}/approve`).expect(200);
    await post(c.accounts, `/vendor-payouts/${p.id}/pay`, {
      paidOn: TODAY,
      method: 'BANK_TRANSFER',
      reference: 'UTR-SECRET-1',
    }).expect(200);
    const code = vendorPayoutCode(p.code);
    const mine = async () =>
      (await vendorNotices('VENDOR_PORTAL_PAYOUT_PAID')).filter((n) =>
        n.message.includes(code),
      );
    const first = await mine();
    expect(first).toHaveLength(1);
    expect(first[0].message).toBe(
      `₹25,000 of ${code} for ${p.name} was paid on ${sentenceDay(TODAY)}.`,
    );
    expect(first[0].documentKey).toMatch(/^vendor-payout-paid:/);
    // The rest, past the released share on the Owner's reason: a second notice, not a changed one.
    await post(c.boss, `/vendor-payouts/${p.id}/pay`, {
      paidOn: TODAY,
      method: 'BANK_TRANSFER',
      overrideReason: 'Client confirmed on call.',
    }).expect(200);
    const both = await mine();
    expect(both).toHaveLength(2);
    expect(both[1].message).toBe(
      `₹25,000 of ${code} for ${p.name} was paid on ${sentenceDay(TODAY)}.`,
    );
    for (const n of both) {
      expect(n.message).not.toMatch(/UTR-SECRET|Client confirmed|Textiles/);
    }
    const payments = await prisma.vendorPayoutPayment.findMany({
      where: { payoutId: p.id },
      select: { id: true },
    });
    expect(both.map((n) => n.documentKey).sort()).toEqual(
      payments.map((x) => `vendor-payout-paid:${x.id}`).sort(),
    );
  });
});
