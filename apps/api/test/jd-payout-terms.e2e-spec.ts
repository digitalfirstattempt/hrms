import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import type { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { priceRevenuePayouts } from './../src/vendor-payouts/payout-sync.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  createPaymentRow,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const TODAY = indiaDay(new Date());

// T-2155 (Excel FLOW-045, FLOW-049, D-22155 to D-22155c): the job's own vendor payout term prices the payout, a
// percent-of-fee incentive can be paid on the money received, and a vendor and a recruiter each see their own
// expected, received, due, overdue and held money.
describe('Job payout terms drive payouts, receipts-basis incentives and own earnings (e2e, T-2155)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const invoiceIds: string[] = [];
  const vendorIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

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

  async function vendor(
    label: string,
    terms: Partial<Prisma.VendorUncheckedCreateInput> = {},
  ): Promise<string> {
    const id = (
      await prisma.vendor.create({
        data: {
          agencyId,
          name: `Deepa ${run} ${label}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: manager.id,
          createdById: boss.id,
          ...terms,
        },
        select: { id: true },
      })
    ).id;
    vendorIds.push(id);
    return id;
  }

  async function term(
    requirementId: string,
    vendorId: string,
    values: Partial<Prisma.RequirementPayoutTermUncheckedCreateInput>,
  ): Promise<void> {
    await prisma.requirementPayoutTerm.create({
      data: {
        requirementId,
        vendorId,
        kind: 'FLAT_PER_JOINING',
        updatedById: manager.id,
        ...values,
      },
    });
  }

  /** A candidate moved to Joined through the API (so `changeStage` runs); returns the joining id. */
  async function join(
    requirementId: string,
    opts: { vendorId?: string; ownerId?: string; joiningDate?: string },
  ): Promise<string> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: opts.ownerId ?? manager.id,
        ...(opts.vendorId
          ? { vendorId: opts.vendorId, vendorConsentAt: new Date() }
          : {}),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: opts.ownerId ?? manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const joining = await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: opts.joiningDate ?? '2026-11-03',
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    return joining.body.id as string;
  }

  const payoutOf = (joiningId: string) =>
    prisma.vendorPayout.findFirst({
      where: { joiningId, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        kind: true,
        flatPaise: true,
        amountPaise: true,
        jdTermKind: true,
        dueOn: true,
        replacementEndsOn: true,
      },
    });

  /** Records `paise` received today on an invoice. */
  async function receive(invoiceId: string, paise: number, day = TODAY) {
    await createPaymentRow(prisma, {
      data: {
        invoiceId,
        amountPaise: paise,
        receivedOn: toDbDate(day),
        method: 'BANK_TRANSFER',
        recordedById: accounts.id,
      },
    });
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { settledPaise: { increment: paise } },
    });
  }

  async function vendorCookie(vendorId: string): Promise<string> {
    const email = `deepa.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0] as string;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    otherRecruiter = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.recruiter = await sessionFor(recruiter);
    c.otherRecruiter = await sessionFor(otherRecruiter);
    c.accounts = await sessionFor(accounts);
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
  });

  afterAll(async () => {
    const own = {
      joining: { submission: { candidateId: { in: candidateIds } } },
    };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.incentiveEvent.deleteMany({
      where: { incentive: { OR: [own, { recipientId: { in: userIds } }] } },
    });
    await prisma.incentive.deleteMany({
      where: { OR: [own, { recipientId: { in: userIds } }] },
    });
    await prisma.incentiveRuleChange.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.incentiveRule.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.payment.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.receipt.deleteMany({ where: { clientId } });
    await prisma.invoiceVoid.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await deleteInvoices(prisma, invoiceIds);
    const payouts = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutPayment.deleteMany({ where: payouts });
    await prisma.vendorPayoutEvent.deleteMany({ where: payouts });
    await prisma.vendorPayoutAdjustment.deleteMany({ where: payouts });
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
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: { in: vendorIds } } },
    });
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

  it("a flat job term prices the payout over the vendor's own terms; with no term the vendor's terms apply as before", async () => {
    const vendorId = await vendor('Flat', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 5_000_000,
      payoutDays: 30,
    });
    const priced = await requirement('Priced');
    const plain = await requirement('Plain');
    await term(priced, vendorId, { amountPaise: 1_200_000 });

    const byTerm = await payoutOf(await join(priced, { vendorId }));
    expect(byTerm).toMatchObject({
      kind: 'FLAT',
      flatPaise: 1_200_000,
      amountPaise: 1_200_000,
      jdTermKind: 'FLAT_PER_JOINING',
    });
    // The vendor's payout days still set the due day.
    expect(byTerm?.dueOn.toISOString().slice(0, 10)).toBe('2026-12-03');

    const byVendor = await payoutOf(await join(plain, { vendorId }));
    expect(byVendor).toMatchObject({
      amountPaise: 5_000_000,
      jdTermKind: null,
    });
  });

  it("a vendor joining on a job with its own replacementDays is guarded for the job's days; a job term alone gets them; no job days falls back to the vendor's; a later change to the job's days moves nothing (T-2308, D-22308)", async () => {
    const vendorId = await vendor('Days', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 5_000_000,
      payoutDays: 30,
      replacementDays: 45,
    });
    const termOnlyVendor = await vendor('TermOnly');
    const jd = await requirement('JdDays');
    const plain = await requirement('NoJdDays');
    await prisma.requirement.update({
      where: { id: jd },
      data: { replacementDays: 90 },
    });
    await term(jd, vendorId, { amountPaise: 1_200_000 });
    await term(jd, termOnlyVendor, { amountPaise: 900_000 });

    const ownJoining = await join(jd, { vendorId });
    const own = await payoutOf(ownJoining);
    expect(own?.replacementEndsOn?.toISOString().slice(0, 10)).toBe(
      '2027-02-01',
    );
    const termOnly = await payoutOf(
      await join(jd, { vendorId: termOnlyVendor }),
    );
    expect(termOnly?.replacementEndsOn?.toISOString().slice(0, 10)).toBe(
      '2027-02-01',
    );
    const fallback = await payoutOf(await join(plain, { vendorId }));
    expect(fallback?.replacementEndsOn?.toISOString().slice(0, 10)).toBe(
      '2026-12-18',
    );

    await prisma.requirement.update({
      where: { id: jd },
      data: { replacementDays: 60 },
    });
    const after = await payoutOf(ownJoining);
    expect(after?.replacementEndsOn?.toISOString().slice(0, 10)).toBe(
      '2027-02-01',
    );

    // The vendor sees the end day on its payout and the days on its term for the shared job, and nothing of the client.
    await prisma.vendorRequirement.create({
      data: { vendorId, requirementId: jd, assignedById: manager.id },
    });
    const cookie = await vendorCookie(vendorId);
    const payouts = await get(cookie, '/vendor-portal/payouts').expect(200);
    const row = (
      payouts.body.items as { id: string; replacementEndsOn: string | null }[]
    ).find((p) => p.id === own!.id);
    expect(row?.replacementEndsOn).toBe('2027-02-01');
    const portalTerm = await get(
      cookie,
      `/vendor-portal/requirements/${jd}/payout-term`,
    );
    expect(portalTerm.status).toBe(200);
    expect(portalTerm.body.term.replacementDays).toBe(60);
    expect(JSON.stringify(portalTerm.body)).not.toMatch(/client|feePaise/i);
  });

  it("a joining on a job with no replacement days is guarded for the client's days, else the vendor's; the job's days still win; a later change to the client's days moves nothing (T-2345, D-22345)", async () => {
    const vendorId = await vendor('ClientDays', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 5_000_000,
      payoutDays: 30,
      replacementDays: 45,
    });
    const termOnlyVendor = await vendor('ClientDaysTermOnly');
    const plain = await requirement('ClientDaysNoJd');
    const jd = await requirement('ClientDaysJd');
    // Made through Prisma, so the create default (the client's days) does not fill the job's own.
    await prisma.requirement.update({
      where: { id: jd },
      data: { replacementDays: 90 },
    });
    await term(plain, termOnlyVendor, { amountPaise: 900_000 });
    const endOf = async (joiningId: string) =>
      (await payoutOf(joiningId))?.replacementEndsOn
        ?.toISOString()
        .slice(0, 10);
    const setClientDays = (days: number | null) =>
      prisma.client.update({
        where: { id: clientId },
        data: { replacementDeadlineDays: days },
      });

    await setClientDays(30);
    try {
      const byClient = await join(plain, { vendorId });
      expect(await endOf(byClient)).toBe('2026-12-03');
      expect(await endOf(await join(plain, { vendorId: termOnlyVendor }))).toBe(
        '2026-12-03',
      );
      expect(await endOf(await join(jd, { vendorId }))).toBe('2027-02-01');

      await setClientDays(60);
      expect(await endOf(byClient)).toBe('2026-12-03');

      await setClientDays(null);
      expect(await endOf(await join(plain, { vendorId }))).toBe('2026-12-18');
    } finally {
      await setClientDays(null);
    }
  });

  it("a closure slab pays every joining of the month the tier the vendor's joinings on the job reach, nothing below the first tier", async () => {
    const vendorId = await vendor('Slab');
    const job = await requirement('Slab');
    await term(job, vendorId, {
      kind: 'CLOSURE_SLAB',
      slabs: [
        { fromJoinings: 2, amountPaise: 100_000 },
        { fromJoinings: 3, amountPaise: 300_000 },
      ],
    });
    const owedOf = async (joiningId: string) => {
      const row = await prisma.vendorPayout.findFirst({
        where: { joiningId, status: { not: 'CANCELLED' } },
        select: { amountPaise: true, adjustmentPaise: true },
      });
      return row ? row.amountPaise + row.adjustmentPaise : null;
    };
    const first = await join(job, { vendorId });
    expect(await payoutOf(first)).toBeNull();
    // Two joinings at fromJoinings 2 pay ₹1,000 each, as `payoutAmountPaise` in @fa/shared says: the first is raised now.
    const second = await join(job, { vendorId });
    expect(await payoutOf(second)).toMatchObject({
      amountPaise: 100_000,
      jdTermKind: 'CLOSURE_SLAB',
    });
    expect(await payoutOf(first)).toMatchObject({
      amountPaise: 100_000,
      jdTermKind: 'CLOSURE_SLAB',
    });
    // The third reaches tier 3: the two earlier rows are topped up with an adjustment and an ADJUSTED audit row.
    const third = await join(job, { vendorId });
    expect(await payoutOf(third)).toMatchObject({ amountPaise: 300_000 });
    expect(await owedOf(first)).toBe(300_000);
    expect(await owedOf(second)).toBe(300_000);
    const firstId = (await payoutOf(first))?.id;
    expect(
      await prisma.vendorPayoutEvent.count({
        where: { payoutId: firstId, kind: 'ADJUSTED' },
      }),
    ).toBe(1);
    // Another month starts the count again.
    expect(
      await payoutOf(await join(job, { vendorId, joiningDate: '2026-10-05' })),
    ).toBeNull();
  });

  it('a percent of revenue waits for the invoice, then takes its share of the line, released as the client pays', async () => {
    const vendorId = await vendor('Revenue');
    const job = await requirement('Revenue');
    await term(job, vendorId, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 1_000,
    });
    const joiningId = await join(job, { vendorId });
    expect(await payoutOf(joiningId)).toBeNull();

    // The invoice raise (`InvoicesService.issue`) calls this in its transaction.
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    await prisma.$transaction((tx) =>
      priceRevenuePayouts(tx, invoiceId, accounts.id),
    );
    const payout = await payoutOf(joiningId);
    // 10% of the ₹10,000 line, before GST.
    expect(payout).toMatchObject({
      kind: 'FLAT',
      amountPaise: 100_000,
      jdTermKind: 'PERCENT_OF_REVENUE',
    });
    // A second run (a later invoice) never raises a second payout.
    await prisma.$transaction((tx) =>
      priceRevenuePayouts(tx, invoiceId, accounts.id),
    );
    expect(
      await prisma.vendorPayout.count({
        where: { joiningId, status: { not: 'CANCELLED' } },
      }),
    ).toBe(1);

    // Nothing is released before the client pays; half the invoice releases half.
    const rowOf = async () =>
      (
        await get(c.boss, `/vendor-payouts?vendorId=${vendorId}&pageSize=10`)
      ).body.items.find((p: { id: string }) => p.id === payout?.id);
    expect((await rowOf()).releasedPaise).toBe(0);
    await receive(invoiceId, 590_000);
    expect((await rowOf()).releasedPaise).toBe(50_000);
  });

  it('a void and a re-raise at a new fee reprice the unpaid payout on the new line with a logged event; an approved one keeps its price (T-2221)', async () => {
    const vendorId = await vendor('Rebill');
    const job = await requirement('Rebill');
    await term(job, vendorId, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 1_000,
    });
    /** An issued invoice on the placement at `feePaise`, priced the way `InvoicesService.issue` prices it. */
    const bill = async (joiningId: string, feePaise: number) => {
      const invoiceId = await invoiceJoining(prisma, {
        clientId,
        joiningId,
        createdById: boss.id,
        paid: false,
        agencyId,
      });
      invoiceIds.push(invoiceId);
      await prisma.invoiceLine.updateMany({
        where: { invoiceId },
        data: { feePaise },
      });
      await prisma.$transaction((tx) =>
        priceRevenuePayouts(tx, invoiceId, accounts.id),
      );
      return invoiceId;
    };
    const voidIt = (invoiceId: string) =>
      post(c.boss, `/invoices/${invoiceId}/void`, {
        reason: 'Billed at the wrong fee.',
      }).expect(200);

    // Unpaid: the first invoice prices 10% of ₹10,000; void, re-raise at ₹15,000, and the payout follows the new line.
    const joiningId = await join(job, { vendorId });
    const first = await bill(joiningId, 1_000_000);
    const before = await payoutOf(joiningId);
    expect(before?.amountPaise).toBe(100_000);
    await voidIt(first);
    await bill(joiningId, 1_500_000);
    const after = await payoutOf(joiningId);
    expect(after).toMatchObject({
      id: before?.id,
      flatPaise: 150_000,
      amountPaise: 150_000,
    });
    const events = await prisma.vendorPayoutEvent.findMany({
      where: { payoutId: after!.id },
      orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
      select: {
        kind: true,
        fromStatus: true,
        toStatus: true,
        fromAmountPaise: true,
        toAmountPaise: true,
        byId: true,
      },
    });
    expect(events.map((e) => e.kind)).toEqual(['CREATED', 'REPRICED']);
    expect(events[1]).toEqual({
      kind: 'REPRICED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      fromAmountPaise: 100_000,
      toAmountPaise: 150_000,
      byId: accounts.id,
    });
    // The Audit Center reads it as a repricing.
    const audit = await get(
      c.boss,
      `/audit-events?area=FINANCE&actorId=${accounts.id}&pageSize=100`,
    ).expect(200);
    expect(
      audit.body.items.some(
        (e: { action: string }) => e.action === 'Vendor payout repriced',
      ),
    ).toBe(true);

    // Approved for payment: a void and a re-raise leave the price and the log alone.
    const approvedJoining = await join(job, { vendorId });
    const approvedFirst = await bill(approvedJoining, 1_000_000);
    const approved = await payoutOf(approvedJoining);
    await prisma.vendorPayout.update({
      where: { id: approved!.id },
      data: { approvedAt: new Date(), approvedById: boss.id },
    });
    await voidIt(approvedFirst);
    await bill(approvedJoining, 1_500_000);
    expect((await payoutOf(approvedJoining))?.amountPaise).toBe(100_000);
    expect(
      await prisma.vendorPayoutEvent.count({
        where: { payoutId: approved!.id, kind: 'REPRICED' },
      }),
    ).toBe(0);
  });

  it("the invoice raise prices only the candidate's own vendor's percent term: another vendor on the job is left alone", async () => {
    const revenueVendor = await vendor('Revenue A');
    const plainVendor = await vendor('Plain B');
    const job = await requirement('Two vendors');
    await term(job, revenueVendor, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 1_000,
    });
    // B had no terms at Joined, then got percent-of-CTC standard terms; the joining has no CTC.
    const joiningId = await join(job, { vendorId: plainVendor });
    expect(await payoutOf(joiningId)).toBeNull();
    await prisma.vendor.update({
      where: { id: plainVendor },
      data: {
        payoutKind: 'PERCENT_OF_CTC',
        payoutBasisPoints: 833,
        payoutDays: 30,
      },
    });
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    // No 400 for the missing CTC inside the invoice raise, and no payout priced from B's later terms.
    await prisma.$transaction((tx) =>
      priceRevenuePayouts(tx, invoiceId, accounts.id),
    );
    expect(await payoutOf(joiningId)).toBeNull();
  });

  it("the staff forecast prices a Selected placement by the job's term for its vendor, the way the payout will be raised", async () => {
    const flatVendor = await vendor('Forecast flat');
    const revenueVendor = await vendor('Forecast revenue', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 9_000_000,
      payoutDays: 15,
    });
    const job = await requirement('Forecast');
    await term(job, flatVendor, { amountPaise: 700_000 });
    await term(job, revenueVendor, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 1_000,
    });
    async function selected(vendorId: string): Promise<string> {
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
      return (
        await prisma.submission.create({
          data: {
            candidateId: candidate.id,
            requirementId: job,
            ownerId: manager.id,
            stage: 'SELECTED',
          },
          select: { id: true },
        })
      ).id;
    }
    const flatPlacement = await selected(flatVendor);
    const revenuePlacement = await selected(revenueVendor);
    const itemOf = async (vendorId: string, id: string) => {
      const res = await get(
        c.boss,
        `/vendor-payouts/forecast?vendorId=${vendorId}&pageSize=100`,
      ).expect(200);
      return res.body.items.find((i: { id: string }) => i.id === id);
    };
    // A vendor whose only terms are the job's is in the forecast, at the term's amount.
    expect(await itemOf(flatVendor, flatPlacement)).toMatchObject({
      kind: 'FLAT',
      expectedPaise: 700_000,
    });
    // A percent of revenue is unknown until the placement is invoiced; the vendor's own flat terms do not price it.
    expect(await itemOf(revenueVendor, revenuePlacement)).toMatchObject({
      kind: 'FLAT',
      expectedPaise: null,
    });
  });

  it("the vendor portal shows the vendor's own expected, due, overdue, held and received money, and none of another vendor's", async () => {
    const vendorId = await vendor('Earner');
    const otherId = await vendor('Other', {
      payoutKind: 'FLAT',
      payoutFlatPaise: 9_000_000,
      payoutDays: 0,
    });
    const job = await requirement('Earnings');
    await term(job, vendorId, { amountPaise: 200_000 });

    // 1: not invoiced, all expected. 2: half paid 10 days ago (overdue) and the rest expected. 3: held.
    await join(job, { vendorId });
    const second = await join(job, { vendorId });
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId: second,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    await receive(invoiceId, 590_000, addDays(TODAY, -10));
    const third = await payoutOf(await join(job, { vendorId }));
    await prisma.vendorPayout.update({
      where: { id: third?.id },
      data: {
        heldAt: new Date(),
        heldById: manager.id,
        holdReason: 'Check',
        adjustmentPaise: -50_000,
      },
    });
    // Another vendor's payout on the same job.
    await join(job, { vendorId: otherId });

    const cookie = await vendorCookie(vendorId);
    const res = await http()
      .get('/api/v1/vendor-portal/payouts/earnings')
      .set('Cookie', cookie)
      .expect(200);
    expect(res.body).toEqual({
      expectedPaise: 300_000,
      receivedPaise: 0,
      duePaise: 0,
      overduePaise: 100_000,
      heldPaise: 150_000,
      adjustedPaise: -50_000,
      asOf: TODAY,
    });
    // Never the client's revenue, fee or invoice (FLOW-049, T-2304).
    expect(JSON.stringify(res.body)).not.toMatch(/fee|revenue|client|invoice/i);
    const list = await http()
      .get('/api/v1/vendor-portal/payouts')
      .set('Cookie', cookie)
      .expect(200);
    expect(list.body.items.length).toBe(3);
    expect(JSON.stringify(list.body)).not.toMatch(
      /"[a-zA-Z]*(fee|revenue|client)[a-zA-Z]*":/i,
    );
    // A staff session is not a vendor session.
    expect((await get(c.boss, '/vendor-portal/payouts/earnings')).status).toBe(
      401,
    );
  });

  it('a receipts-basis incentive is raised on each receipt for the share collected, each due its receipt plus 7 (T-2333); each recruiter sees only their own', async () => {
    expect(
      (
        await post(c.boss, '/incentive-rules', {
          name: `Flat on receipts ${run}`,
          roleScope: 'RECRUITER',
          kind: 'PER_JOINING',
          amountPaise: 100_000,
          onReceipts: true,
        })
      ).body.message,
    ).toBe('Only a percent rule can be paid on the fee received.');
    const rule = await post(c.boss, '/incentive-rules', {
      name: `On receipts ${run}`,
      roleScope: 'RECRUITER',
      kind: 'PERCENT_OF_FEE',
      basisPoints: 1_000,
      onReceipts: true,
    }).expect(201);
    expect(rule.body.onReceipts).toBe(true);

    const job = await requirement('Incentive');
    const joiningId = await join(job, {
      ownerId: recruiter.id,
      joiningDate: TODAY,
    });
    const invoiceId = await invoiceJoining(prisma, {
      clientId,
      joiningId,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(invoiceId);
    const incentives = () =>
      prisma.incentive.findMany({
        where: { ruleId: rule.body.id },
        orderBy: { receiptOn: 'asc' },
        select: {
          recipientId: true,
          amountPaise: true,
          feePaise: true,
          dueOn: true,
          receiptOn: true,
        },
      });

    // Invoiced, unpaid: not raised, but the rule's share of the line is the recruiter's Expected (T-2222, D-22222).
    const earnings = async (cookie: string) =>
      (await get(cookie, '/incentives/earnings').expect(200)).body;
    await post(c.boss, '/incentives/refresh').expect(200);
    expect(await incentives()).toEqual([]);
    expect(await earnings(c.recruiter)).toMatchObject({
      expectedPaise: 100_000,
      duePaise: 0,
      receivedPaise: 0,
    });
    expect((await earnings(c.otherRecruiter)).expectedPaise).toBe(0);

    // Part paid 10 days ago: the collected half is released at once, due that receipt + 7 (overdue now), the rest expected.
    const firstDay = addDays(TODAY, -10);
    await receive(invoiceId, 590_000, firstDay);
    await post(c.boss, '/incentives/refresh').expect(200);
    expect(await incentives()).toEqual([
      {
        recipientId: recruiter.id,
        amountPaise: 50_000,
        feePaise: 500_000,
        dueOn: toDbDate(addDays(firstDay, 7)),
        receiptOn: toDbDate(firstDay),
      },
    ]);
    expect(await earnings(c.recruiter)).toMatchObject({
      expectedPaise: 50_000,
      overduePaise: 50_000,
      duePaise: 0,
    });

    // Paid in full today, before any sweep: the second part is already the recruiter's Due, never in no bucket.
    await receive(invoiceId, 590_000);
    expect(await incentives()).toHaveLength(1);
    expect(await earnings(c.recruiter)).toMatchObject({
      expectedPaise: 0,
      duePaise: 50_000,
      overduePaise: 50_000,
    });

    // The sweep raises the second part: one row per receipt, 10% of the fee in all, counted once.
    await post(c.boss, '/incentives/refresh').expect(200);
    await post(c.boss, '/incentives/refresh').expect(200);
    expect(await incentives()).toEqual([
      expect.objectContaining({ amountPaise: 50_000 }),
      {
        recipientId: recruiter.id,
        amountPaise: 50_000,
        feePaise: 500_000,
        dueOn: toDbDate(addDays(TODAY, 7)),
        receiptOn: toDbDate(TODAY),
      },
    ]);

    const mine = await get(c.recruiter, '/incentives/earnings').expect(200);
    expect(mine.body).toMatchObject({
      expectedPaise: 0,
      duePaise: 50_000,
      overduePaise: 50_000,
      heldPaise: 0,
      receivedPaise: 0,
    });
    expect(mine.body.adjustedPaise).toBe(0);
    expect(JSON.stringify(mine.body)).not.toMatch(
      /fee|revenue|client|invoice/i,
    );
    const theirs = await get(c.otherRecruiter, '/incentives/earnings').expect(
      200,
    );
    expect(theirs.body).toMatchObject({
      expectedPaise: 0,
      duePaise: 0,
      overduePaise: 0,
      heldPaise: 0,
      receivedPaise: 0,
      adjustedPaise: 0,
    });

    // An incentive cancelled after approval is money taken back: adjusted, no longer due (T-2304, D-22304).
    const raised = await prisma.incentive.findFirstOrThrow({
      where: { ruleId: rule.body.id, receiptOn: toDbDate(TODAY) },
      select: { id: true },
    });
    await post(c.boss, `/incentives/${raised.id}/approve`).expect(200);
    await post(c.boss, `/incentives/${raised.id}/cancel`, {
      reason: 'Candidate left',
    }).expect(200);
    expect(await earnings(c.recruiter)).toMatchObject({
      duePaise: 0,
      adjustedPaise: -50_000,
    });
    expect((await earnings(c.otherRecruiter)).adjustedPaise).toBe(0);
  });

  it('the payment that settles the invoice raises the receipts-basis incentive once; a later payment or Incentives read adds nothing (T-2222a)', async () => {
    const rule = await post(c.boss, '/incentive-rules', {
      name: `Raised on payment ${run}`,
      roleScope: 'RECRUITER',
      kind: 'PERCENT_OF_FEE',
      basisPoints: 500,
      onReceipts: true,
    }).expect(201);
    const job = await requirement('Raise on payment');
    const ofJoining = (joiningId: string) =>
      prisma.incentive.findMany({
        where: { joiningId, ruleId: rule.body.id },
        select: {
          recipientId: true,
          amountPaise: true,
          feePaise: true,
          events: { select: { kind: true } },
        },
      });

    // Part paid through the quick form, then settled by allocating a receipt: raised on the settling allocation.
    const first = await join(job, {
      ownerId: recruiter.id,
      joiningDate: TODAY,
    });
    const firstInvoice = await invoiceJoining(prisma, {
      clientId,
      joiningId: first,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(firstInvoice);
    const earlier = addDays(TODAY, -3);
    await prisma.invoice.update({
      where: { id: firstInvoice },
      data: { invoiceDate: toDbDate(addDays(TODAY, -5)) },
    });
    await post(c.accounts, '/payments', {
      invoiceId: firstInvoice,
      amountPaise: 590_000,
      receivedOn: earlier,
      method: 'BANK_TRANSFER',
    }).expect(201);
    // The first part is raised by that payment alone (T-2333): half the fee, 5% of it.
    expect(await ofJoining(first)).toEqual([
      {
        recipientId: recruiter.id,
        amountPaise: 25_000,
        feePaise: 500_000,
        events: [{ kind: 'RAISED' }],
      },
    ]);
    const receipt = await post(c.accounts, '/receipts', {
      clientId,
      amountPaise: 590_000,
      receivedOn: TODAY,
      method: 'BANK_TRANSFER',
    }).expect(201);
    expect(await ofJoining(first)).toHaveLength(1);
    await post(c.accounts, `/receipts/${receipt.body.id}/allocate`, {
      allocations: [{ invoiceId: firstInvoice, amountPaise: 590_000 }],
    }).expect(200);
    const part = {
      recipientId: recruiter.id,
      amountPaise: 25_000,
      feePaise: 500_000,
      events: [{ kind: 'RAISED' }],
    };
    expect(await ofJoining(first)).toEqual([part, part]);
    const raised = [
      {
        recipientId: recruiter.id,
        amountPaise: 50_000,
        feePaise: 1_000_000,
        events: [{ kind: 'RAISED' }],
      },
    ];

    // Paid in one go with a new receipt and its allocation: raised at once, nobody opened Incentives.
    const second = await join(job, {
      ownerId: recruiter.id,
      joiningDate: TODAY,
    });
    const secondInvoice = await invoiceJoining(prisma, {
      clientId,
      joiningId: second,
      createdById: boss.id,
      paid: false,
      agencyId,
    });
    invoiceIds.push(secondInvoice);
    await post(c.accounts, '/receipts', {
      clientId,
      amountPaise: 1_180_000,
      receivedOn: TODAY,
      method: 'BANK_TRANSFER',
      allocations: [{ invoiceId: secondInvoice, amountPaise: 1_180_000 }],
    }).expect(201);
    expect(await ofJoining(second)).toEqual(raised);

    // A further payment on the settled invoice is refused and raises nothing; the sweep adds no second row.
    await post(c.accounts, '/payments', {
      invoiceId: firstInvoice,
      amountPaise: 1_000,
      receivedOn: TODAY,
      method: 'BANK_TRANSFER',
    }).expect(400);
    await get(c.boss, '/incentives').expect(200);
    await post(c.boss, '/incentives/refresh').expect(200);
    expect(await ofJoining(first)).toEqual([part, part]);
    expect(await ofJoining(second)).toEqual(raised);
    expect(
      (await get(c.recruiter, '/incentives/earnings').expect(200)).body
        .duePaise,
    ).toBeGreaterThanOrEqual(100_000);
  });
});
