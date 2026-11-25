import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import type { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { priceRevenuePayouts } from './../src/vendor-payouts/payout-sync.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const KIND = 'VENDOR_CANDIDATE_JOINED' as const;

// T-2341 (D-22341): a vendor's candidate moved to Joined tells the vendor, with its own payout amount and due day, in a
// portal notice and one queued email to its main login; a move out and back does not repeat it; a percent-of-revenue job
// term says the amount follows the invoice, and the invoice raise sends it.
describe('Vendor joined and payout notices (e2e, T-2341)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];
  const vendorIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let bossCookie: string;
  let clientId: string;

  const post = (path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function vendor(
    label: string,
    terms: Partial<Prisma.VendorUncheckedCreateInput> = {},
  ): Promise<{ id: string; loginId: string }> {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        ...terms,
        logins: {
          create: {
            email: `deepa.joined.${randomUUID()}@agency.test`,
            passwordHash: 'not-a-real-hash',
            isMain: true,
            createdById: manager.id,
          },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorIds.push(row.id);
    return { id: row.id, loginId: row.logins[0].id };
  }

  async function requirement(label: string): Promise<string> {
    return (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `${label} ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
  }

  /** A vendor candidate, Selected with a joining; returns the submission and joining ids. */
  async function selected(requirementId: string, vendorId: string) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true, name: true },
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
    const joining = await post('/joinings', {
      submissionId: submission.id,
      joiningDate: '2026-11-03',
    }).expect(201);
    return {
      submissionId: submission.id,
      joiningId: joining.body.id as string,
      name: candidate.name,
    };
  }

  const move = (submissionId: string, stage: string) =>
    post(`/submissions/${submissionId}/move`, { stage }).expect(200);

  const notices = (vendorId: string) =>
    prisma.vendorNotification.findMany({
      where: { vendorId, kind: KIND },
      select: { documentKey: true, message: true, hidden: true },
      orderBy: { createdAt: 'asc' },
    });
  const emails = (loginId: string) =>
    prisma.notificationEmail.findMany({
      where: { vendorUserId: loginId, kind: KIND },
      select: { text: true, cc: true, userId: true },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    bossCookie = await sessionFor(boss);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
          approvalStatus: 'APPROVED',
        },
        select: { id: true },
      })
    ).id;
    // The agency mails this kind (D-2148); in-app stays on.
    await prisma.notificationEventSetting.create({
      data: {
        agencyId,
        kind: KIND,
        email: true,
        ccEmails: ['vendor-desk@example.test'],
        recipientRoles: [],
        recipientUserIds: [],
      },
    });
  });

  afterAll(async () => {
    await prisma.notificationEmail.deleteMany({ where: { agencyId } });
    await prisma.notificationEventSetting.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.vendorNotification.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await deleteInvoices(prisma, invoiceIds);
    const payouts = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutEvent.deleteMany({ where: payouts });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    const req = { requirement: { clientId } };
    await prisma.vendorRequirement.deleteMany({ where: req });
    await prisma.requirementPayoutTermChange.deleteMany({ where: req });
    await prisma.requirementPayoutTerm.deleteMany({ where: req });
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

  it('Joined writes one vendor notice and one email to the main login with the amount; a move out and back does not repeat it', async () => {
    const { id: vendorId, loginId } = await vendor('Flat', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 1_500_000,
      payoutDays: 30,
    });
    const job = await requirement('Telecaller');
    const placed = await selected(job, vendorId);
    await move(placed.submissionId, 'JOINED');

    const first = await notices(vendorId);
    expect(first).toEqual([
      {
        documentKey: `vendor-joined:${placed.joiningId}`,
        // The job is not shared with the vendor (D-22200), so its title stays out; the client never appears.
        message: `${placed.name} joined on 3 Nov 2026. Your payout is ₹15,000, due on 3 Dec 2026.`,
        hidden: false,
      },
    ]);
    expect(first[0].message).not.toContain('Textiles');
    const mails = await emails(loginId);
    expect(mails).toEqual([{ text: first[0].message, cc: [], userId: null }]);

    // Dropped holds the payout; back at Joined the live payout stands: no second notice or email.
    await move(placed.submissionId, 'DROPPED');
    await move(placed.submissionId, 'JOINED');
    expect(await notices(vendorId)).toHaveLength(1);
    expect(await emails(loginId)).toHaveLength(1);
  });

  it('a payout cancelled and raised again for the same joining does not tell the vendor twice; a shared job is named', async () => {
    const { id: vendorId, loginId } = await vendor('Rejoin', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 2_000_000,
      payoutDays: 0,
    });
    const job = await requirement('Driver');
    await prisma.vendorRequirement.create({
      data: { vendorId, requirementId: job, assignedById: manager.id },
    });
    const placed = await selected(job, vendorId);
    await move(placed.submissionId, 'JOINED');
    // Out of Joined to another stage cancels the payout; Joined again raises a new payout row.
    await move(placed.submissionId, 'SELECTED');
    await move(placed.submissionId, 'JOINED');
    expect(
      await prisma.vendorPayout.count({
        where: { joiningId: placed.joiningId },
      }),
    ).toBe(2);

    const rows = await notices(vendorId);
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe(
      `${placed.name} joined for Driver ${run} on 3 Nov 2026. Your payout is ₹20,000, due on 3 Nov 2026.`,
    );
    expect(await emails(loginId)).toHaveLength(1);
  });

  it('a percent-of-revenue term says the amount follows the invoice, and the invoice raise sends the amount', async () => {
    const { id: vendorId, loginId } = await vendor('Revenue');
    const job = await requirement('Revenue');
    await prisma.requirementPayoutTerm.create({
      data: {
        requirementId: job,
        vendorId,
        kind: 'PERCENT_OF_REVENUE',
        basisPoints: 1_000,
        updatedById: manager.id,
      },
    });
    const placed = await selected(job, vendorId);
    await move(placed.submissionId, 'JOINED');

    const pending = await notices(vendorId);
    expect(pending).toEqual([
      {
        documentKey: `vendor-joined:${placed.joiningId}`,
        message: `${placed.name} joined on 3 Nov 2026. Your payout for this joining is confirmed once the client is invoiced.`,
        hidden: false,
      },
    ]);

    // The invoice raise (`InvoicesService.issue`) prices it in its transaction.
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId: placed.joiningId,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    await prisma.$transaction((tx) =>
      priceRevenuePayouts(tx, invoiceId, boss.id),
    );
    const payout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joiningId: placed.joiningId },
      select: { id: true },
    });
    const rows = await notices(vendorId);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({
      documentKey: `vendor-payout-priced:${payout.id}`,
      // 10% of the ₹10,000 line, due on the joining day (no vendor terms).
      message: `The payout for ${placed.name}, who joined on 3 Nov 2026, is now priced. Your payout is ₹1,000, due on 3 Nov 2026.`,
      hidden: false,
    });
    expect((await emails(loginId)).map((m) => m.text)).toEqual(
      rows.map((r) => r.message),
    );

    // A second run of the raise prices nothing new and tells nobody again.
    await prisma.$transaction((tx) =>
      priceRevenuePayouts(tx, invoiceId, boss.id),
    );
    expect(await notices(vendorId)).toHaveLength(2);
  });

  it('a vendor with no payout terms is still told at Joined, by default with no agency rule, once (T-2341a)', async () => {
    // No agency rule for this test: a popup kind emails the main login by default (T-2343, D-22343).
    await prisma.notificationEventSetting.deleteMany({
      where: { agencyId, kind: KIND },
    });
    try {
      const { id: vendorId, loginId } = await vendor('NoTerms');
      const job = await requirement('Picker');
      const placed = await selected(job, vendorId);
      await move(placed.submissionId, 'JOINED');

      const message = `${placed.name} joined on 3 Nov 2026. The agency will confirm your payout for this joining.`;
      expect(
        await prisma.vendorPayout.count({
          where: { joiningId: placed.joiningId },
        }),
      ).toBe(0);
      const rows = await notices(vendorId);
      expect(rows).toEqual([
        {
          documentKey: `vendor-joined:${placed.joiningId}`,
          message,
          hidden: false,
        },
      ]);
      expect(rows[0].message).not.toContain('Textiles');
      expect(rows[0].message).not.toContain('₹');
      expect(await emails(loginId)).toEqual([
        { text: message, cc: [], userId: null },
      ]);

      // Dropped and Joined again: still one notice and one email.
      await move(placed.submissionId, 'DROPPED');
      await move(placed.submissionId, 'JOINED');
      expect(await notices(vendorId)).toHaveLength(1);
      expect(await emails(loginId)).toHaveLength(1);

      // Terms added later and a payout raised on the next Joined: the joined key is used, so no second notice.
      await prisma.vendor.update({
        where: { id: vendorId },
        data: { payoutKind: 'FLAT', payoutFlatPaise: 500_000, payoutDays: 0 },
      });
      await move(placed.submissionId, 'SELECTED');
      await move(placed.submissionId, 'JOINED');
      expect(
        await prisma.vendorPayout.count({
          where: { joiningId: placed.joiningId },
        }),
      ).toBe(1);
      expect(await notices(vendorId)).toHaveLength(1);
      expect(await emails(loginId)).toHaveLength(1);
    } finally {
      await prisma.notificationEventSetting.create({
        data: {
          agencyId,
          kind: KIND,
          email: true,
          ccEmails: ['vendor-desk@example.test'],
          recipientRoles: [],
          recipientUserIds: [],
        },
      });
    }
  });
});
