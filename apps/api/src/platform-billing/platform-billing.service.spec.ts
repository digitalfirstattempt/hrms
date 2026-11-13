import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformInvoiceNoticesService } from './platform-invoice-notices.service.js';
import { PlatformBillingService } from './platform-billing.service.js';

const OPERATOR = {
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_OPERATOR = { ...OPERATOR, platformAdmin: false };
const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const START = new Date('2026-11-01T00:00:00Z');
const END = new Date('2026-12-01T00:00:00Z');

function invoiceRow(over: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    code: 1,
    number: 'SUB/26-27/0001',
    agencyId: AGENCY,
    planName: 'Growth',
    interval: 'MONTHLY',
    periodStart: START,
    periodEnd: END,
    invoiceDate: new Date('2026-11-13T00:00:00Z'),
    dueDate: new Date('2026-11-20T00:00:00Z'),
    sellerName: 'Platform Pvt Ltd',
    sellerGstin: '29ABCDE1234F1Z5',
    sellerAddress: 'Bengaluru',
    sellerPan: 'ABCDE1234F',
    sacCode: '998314',
    placeOfSupply: 'Karnataka (29)',
    buyerName: 'Deepa Staffing',
    buyerGstin: null,
    buyerAddress: null,
    interState: false,
    subtotalPaise: 100_000,
    gstRatePercent: 18,
    cgstPaise: 9_000,
    sgstPaise: 9_000,
    igstPaise: 0,
    totalPaise: 118_000,
    totalInWords: 'words',
    status: 'ISSUED',
    voidedAt: null,
    voidReason: null,
    createdAt: new Date('2026-11-13T01:00:00Z'),
    agency: { name: 'Deepa Staffing' },
    issuedBy: { name: 'Op' },
    payments: [] as { amountPaise: number }[],
    ...over,
  };
}

function paymentRow(over: Record<string, unknown> = {}) {
  return {
    id: 'pay-1',
    code: 1,
    invoiceId: 'inv-1',
    agencyId: AGENCY,
    amountPaise: 50_000,
    receivedOn: new Date('2026-11-10T00:00:00Z'),
    method: 'BANK_TRANSFER',
    reference: null,
    notes: null,
    reversedAt: null,
    reversalReason: null,
    createdAt: new Date('2026-11-10T01:00:00Z'),
    invoice: { number: 'SUB/26-27/0001' },
    agency: { name: 'Deepa Staffing' },
    recordedBy: { name: 'Op' },
    ...over,
  };
}

function setup() {
  const db = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    agencySubscription: { findFirst: vi.fn() },
    platformInvoice: {
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    platformPayment: {
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      aggregate: vi.fn(),
    },
    platformCreditNote: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
    },
    platformTransaction: { findMany: vi.fn(), count: vi.fn(), create: vi.fn() },
    platformSellerProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    agency: {
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    agencyBillingChange: { create: vi.fn() },
  };
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  const notices = { issued: vi.fn().mockResolvedValue(undefined) };
  const service = new PlatformBillingService(
    db as unknown as PrismaService,
    notices as unknown as PlatformInvoiceNoticesService,
  );
  return { db, notices, service };
}

function activeSub(over: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    status: 'ACTIVE',
    interval: 'MONTHLY',
    pricePaise: 100_000,
    currentPeriodStart: START,
    currentPeriodEnd: END,
    plan: { name: 'Growth' },
    agency: {
      name: 'Deepa Staffing',
      billingName: null,
      billingGstin: null,
      billingAddress: null,
    },
    ...over,
  };
}

describe('PlatformBillingService platform gate', () => {
  it.each([
    ['issue', (s: PlatformBillingService) => s.issue(NOT_OPERATOR, AGENCY)],
    [
      'listAllInvoices',
      (s: PlatformBillingService) =>
        s.listAllInvoices(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'getAnyInvoice',
      (s: PlatformBillingService) => s.getAnyInvoice(NOT_OPERATOR, 'x'),
    ],
    [
      'listAllPayments',
      (s: PlatformBillingService) =>
        s.listAllPayments(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'listAllTransactions',
      (s: PlatformBillingService) =>
        s.listAllTransactions(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'listAllCreditNotes',
      (s: PlatformBillingService) =>
        s.listAllCreditNotes(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'agencies',
      (s: PlatformBillingService) =>
        s.agencies(NOT_OPERATOR, { page: 1, pageSize: 10 }),
    ],
    [
      'voidInvoice',
      (s: PlatformBillingService) => s.voidInvoice(NOT_OPERATOR, 'x', 'r'),
    ],
    [
      'recordPayment',
      (s: PlatformBillingService) =>
        s.recordPayment(NOT_OPERATOR, 'x', {
          amountPaise: 1,
          receivedOn: '2026-11-01',
          method: 'CASH',
        } as never),
    ],
    [
      'reversePayment',
      (s: PlatformBillingService) => s.reversePayment(NOT_OPERATOR, 'x', 'r'),
    ],
    [
      'sellerProfile',
      (s: PlatformBillingService) => s.sellerProfile(NOT_OPERATOR),
    ],
    [
      'updateSellerProfile',
      (s: PlatformBillingService) =>
        s.updateSellerProfile(NOT_OPERATOR, {
          legalName: 'a',
          gstin: '29ABCDE1234F1Z5',
          address: 'b',
        } as never),
    ],
  ])(
    '%s is 403 for a caller who is not a platform admin, before any query',
    async (_n, call) => {
      const { db, service } = setup();
      await expect(call(service)).rejects.toThrow(ForbiddenException);
      expect(db.$transaction).not.toHaveBeenCalled();
      expect(db.platformInvoice.findFirst).not.toHaveBeenCalled();
    },
  );

  it('refuses an Owner of the platform agency who lacks the admin flag, and a platform admin of another agency', async () => {
    const { service } = setup();
    await expect(service.sellerProfile(NOT_OPERATOR)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.sellerProfile({ ...OPERATOR, agencyId: AGENCY }),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('PlatformBillingService.issueForPeriod', () => {
  function seller(gstin = '29ABCDE1234F1Z5') {
    return {
      gstin,
      legalName: 'Platform Pvt Ltd',
      address: 'Bengaluru',
      sacCode: '998314',
    };
  }

  it('is 404 when the agency has no subscription', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(null);
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('returns the live invoice of the period and writes nothing, without telling the owners again', async () => {
    const { db, notices, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub());
    db.platformInvoice.findFirst.mockResolvedValue(invoiceRow());
    const out = await service.issueForPeriod(AGENCY, 'op-1', NOW);
    expect(out.created).toBe(false);
    expect(out.invoice.number).toBe('SUB/26-27/0001');
    expect(db.platformInvoice.create).not.toHaveBeenCalled();
    expect(notices.issued).not.toHaveBeenCalled();
  });

  it.each([
    ['TRIALING', 'free trial'],
    ['CANCELLED', 'not active'],
  ])('refuses to bill a %s subscription', async (status, text) => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub({ status }));
    db.platformInvoice.findFirst.mockResolvedValue(null);
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      new RegExp(text),
    );
  });

  it('refuses a period that costs nothing', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(
      activeSub({ pricePaise: 0 }),
    );
    db.platformInvoice.findFirst.mockResolvedValue(null);
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      /costs nothing/,
    );
  });

  it('needs the seller profile before it bills', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub());
    db.platformInvoice.findFirst.mockResolvedValue(null);
    db.platformSellerProfile.findUnique.mockResolvedValue(null);
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('refuses a GSTIN that does not start with a state code', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub());
    db.platformInvoice.findFirst.mockResolvedValue(null);
    db.platformSellerProfile.findUnique.mockResolvedValue(
      seller('00ABCDE1234F1Z5'),
    );
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      /GST state code/,
    );
  });

  it('issues an intra-state invoice (CGST + SGST), numbers it, logs it and tells the owners', async () => {
    const { db, notices, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub());
    db.platformInvoice.findFirst.mockResolvedValue(null);
    db.platformSellerProfile.findUnique.mockResolvedValue(seller());
    db.$queryRaw
      .mockResolvedValueOnce([]) // lock
      .mockResolvedValueOnce([{ lastSeq: 7 }]);
    db.platformInvoice.create.mockResolvedValue({ id: 'inv-1' });
    db.platformInvoice.findFirstOrThrow.mockResolvedValue(invoiceRow());
    const out = await service.issueForPeriod(AGENCY, 'op-1', NOW);
    expect(out.created).toBe(true);
    const data = (
      db.platformInvoice.create.mock.calls[0]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).toMatchObject({
      seq: 7,
      number: 'SUB/26-27/0007',
      interState: false,
      subtotalPaise: 100_000,
      igstPaise: 0,
      buyerName: 'Deepa Staffing',
      issuedById: 'op-1',
    });
    expect(data.cgstPaise).toBe(data.sgstPaise);
    expect((data.cgstPaise as number) * 2 + 100_000).toBe(data.totalPaise);
    expect(db.platformTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'INVOICE_ISSUED',
        actorId: 'op-1',
      }),
    });
    expect(notices.issued).toHaveBeenCalledTimes(1);
  });

  it('charges IGST when the agency is registered in another state, and bills the billing name', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(
      activeSub({
        agency: {
          name: 'Deepa Staffing',
          billingName: 'Deepa Staffing LLP',
          billingGstin: '27ABCDE1234F1Z5',
          billingAddress: 'Mumbai',
        },
      }),
    );
    db.platformInvoice.findFirst.mockResolvedValue(null);
    db.platformSellerProfile.findUnique.mockResolvedValue(seller());
    db.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ lastSeq: 1 }]);
    db.platformInvoice.create.mockResolvedValue({ id: 'inv-1' });
    db.platformInvoice.findFirstOrThrow.mockResolvedValue(invoiceRow());
    await service.issue(OPERATOR, AGENCY, NOW);
    const data = (
      db.platformInvoice.create.mock.calls[0]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).toMatchObject({
      interState: true,
      cgstPaise: 0,
      sgstPaise: 0,
      buyerName: 'Deepa Staffing LLP',
      placeOfSupply: 'Maharashtra (27)',
    });
    expect(data.igstPaise).toBe(18_000);
  });

  it('throws when the invoice counter returns no number', async () => {
    const { db, service } = setup();
    db.agencySubscription.findFirst.mockResolvedValue(activeSub());
    db.platformInvoice.findFirst.mockResolvedValue(null);
    db.platformSellerProfile.findUnique.mockResolvedValue(seller());
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(service.issueForPeriod(AGENCY, null, NOW)).rejects.toThrow(
      /counter returned no number/,
    );
  });
});

describe('PlatformBillingService.creditUnusedIn', () => {
  const sub = {
    id: 'sub-1',
    agencyId: AGENCY,
    periodStart: START,
    periodEnd: END,
  };

  it('gives no note when no live invoice covers the period', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue(null);
    await expect(
      service.creditUnusedIn(db as never, sub, null, NOW),
    ).resolves.toBe(0);
  });

  it('gives no second note for an invoice already credited', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      id: 'i',
      number: 'n',
      subtotalPaise: 100,
      interState: false,
      creditNotes: [{ id: 'c' }],
    });
    await expect(
      service.creditUnusedIn(db as never, sub, null, NOW),
    ).resolves.toBe(0);
    expect(db.platformCreditNote.create).not.toHaveBeenCalled();
  });

  it('gives no note when the period is over', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      id: 'i',
      number: 'n',
      subtotalPaise: 100_000,
      interState: false,
      creditNotes: [],
    });
    await expect(
      service.creditUnusedIn(
        db as never,
        sub,
        null,
        new Date('2026-12-05T00:00:00Z'),
      ),
    ).resolves.toBe(0);
  });

  it('credits the unused days with tax and its own numbered note', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      number: 'SUB/26-27/0001',
      subtotalPaise: 300_000,
      interState: true,
      creditNotes: [],
    });
    db.$queryRaw.mockResolvedValue([{ lastSeq: 3 }]);
    // 30 day period, now = day 10 start: 20 whole days left of 30
    const total = await service.creditUnusedIn(
      db as never,
      sub,
      'op-1',
      new Date('2026-11-11T00:00:00Z'),
    );
    const data = (
      db.platformCreditNote.create.mock.calls[0]![0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).toMatchObject({
      number: 'SCN/26-27/0003',
      unusedDays: 20,
      totalDays: 30,
      subtotalPaise: 200_000,
      cgstPaise: 0,
      igstPaise: 36_000,
      totalPaise: 236_000,
      createdById: 'op-1',
    });
    expect(total).toBe(236_000);
    expect(data.reason).toContain('20 of 30 days of SUB/26-27/0001');
  });

  it('throws when the credit note counter returns no row', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      number: 'n',
      subtotalPaise: 300_000,
      interState: false,
      creditNotes: [],
    });
    db.$queryRaw.mockResolvedValue([]);
    await expect(
      service.creditUnusedIn(db as never, sub, null, NOW),
    ).rejects.toThrow(/credit note counter/);
  });
});

describe('PlatformBillingService reads', () => {
  it('lists invoices with scope, agency, status and search filters and maps standing and paid money', async () => {
    const { db, service } = setup();
    db.platformInvoice.findMany.mockResolvedValue([
      invoiceRow({
        payments: [{ amountPaise: 18_000 }, { amountPaise: 100_000 }],
      }),
    ]);
    db.platformInvoice.count.mockResolvedValue(1);
    const page = await service.listInvoices(
      { agencyId: AGENCY },
      {
        page: 1,
        pageSize: 20,
        agencyId: AGENCY,
        status: 'ISSUED',
        q: 'SUB',
      } as never,
      NOW,
    );
    const where = (
      db.platformInvoice.findMany.mock.calls[0]![0] as {
        where: { AND: unknown[] };
      }
    ).where;
    expect(where.AND).toHaveLength(4);
    expect(page.items[0]).toMatchObject({
      paidPaise: 118_000,
      outstandingPaise: 0,
      agencyName: 'Deepa Staffing',
      dueDate: '2026-11-20',
    });
    expect(page.total).toBe(1);
  });

  it('lists with only the scope when no filter is given', async () => {
    const { db, service } = setup();
    db.platformInvoice.findMany.mockResolvedValue([]);
    db.platformInvoice.count.mockResolvedValue(0);
    await service.listAllInvoices(OPERATOR, { page: 1, pageSize: 20 } as never);
    const where = (
      db.platformInvoice.findMany.mock.calls[0]![0] as {
        where: { AND: unknown[] };
      }
    ).where;
    expect(where.AND).toEqual([{}]);
  });

  it('getInvoice is 404 outside the scope and getAnyInvoice reads any agency', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue(null);
    await expect(service.getInvoice({ agencyId: AGENCY }, 'x')).rejects.toThrow(
      NotFoundException,
    );
    db.platformInvoice.findFirst.mockResolvedValue(invoiceRow());
    const inv = await service.getAnyInvoice(OPERATOR, 'inv-1');
    expect(inv.id).toBe('inv-1');
    expect(db.platformInvoice.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'inv-1' }, {}] } }),
    );
  });

  it('lists payments with a search over reference and invoice number', async () => {
    const { db, service } = setup();
    db.platformPayment.findMany.mockResolvedValue([paymentRow()]);
    db.platformPayment.count.mockResolvedValue(1);
    const page = await service.listPayments({ agencyId: AGENCY }, {
      page: 2,
      pageSize: 5,
      q: 'UTR',
      agencyId: AGENCY,
    } as never);
    expect(page.items[0]).toMatchObject({
      invoiceNumber: 'SUB/26-27/0001',
      receivedOn: '2026-11-10',
      recordedByName: 'Op',
    });
    expect(page.page).toBe(2);
    await service.listAllPayments(OPERATOR, { page: 1, pageSize: 5 } as never);
  });

  it('lists transactions and tolerates a system actor and no payment', async () => {
    const { db, service } = setup();
    db.platformTransaction.findMany.mockResolvedValue([
      {
        id: 't1',
        kind: 'INVOICE_ISSUED',
        agencyId: AGENCY,
        invoiceId: 'inv-1',
        amountPaise: 118_000,
        note: null,
        createdAt: NOW,
        agency: { name: 'Deepa Staffing' },
        invoice: { number: 'SUB/26-27/0001' },
        payment: null,
        actor: null,
      },
      {
        id: 't2',
        kind: 'PAYMENT_RECORDED',
        agencyId: AGENCY,
        invoiceId: 'inv-1',
        amountPaise: 5,
        note: 'n',
        createdAt: NOW,
        agency: { name: 'Deepa Staffing' },
        invoice: { number: 'SUB/26-27/0001' },
        payment: { code: 4 },
        actor: { name: 'Op' },
      },
    ]);
    db.platformTransaction.count.mockResolvedValue(2);
    const page = await service.listTransactions({}, {
      page: 1,
      pageSize: 10,
      agencyId: AGENCY,
    } as never);
    expect(page.items[0]).toMatchObject({ paymentCode: null, actorName: null });
    expect(page.items[1]).toMatchObject({ paymentCode: 4, actorName: 'Op' });
    await service.listAllTransactions(OPERATOR, {
      page: 1,
      pageSize: 10,
    } as never);
  });

  it('lists credit notes with a padded code', async () => {
    const { db, service } = setup();
    db.platformCreditNote.findMany.mockResolvedValue([
      {
        id: 'c1',
        code: 12,
        number: 'SCN/26-27/0001',
        agencyId: AGENCY,
        agency: { name: 'Deepa Staffing' },
        invoiceId: 'inv-1',
        invoice: { number: 'SUB/26-27/0001' },
        noteDate: new Date('2026-11-11T00:00:00Z'),
        unusedDays: 20,
        totalDays: 30,
        subtotalPaise: 1,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 1,
        totalInWords: 'x',
        reason: 'r',
        createdAt: NOW,
      },
    ]);
    db.platformCreditNote.count.mockResolvedValue(1);
    const page = await service.listAllCreditNotes(OPERATOR, {
      page: 1,
      pageSize: 10,
      agencyId: AGENCY,
    } as never);
    expect(page.items[0]!.code).toBe('PCN-0012');
    expect(page.items[0]!.noteDate).toBe('2026-11-11');
  });

  it('summarises what an agency owes from the database sums', async () => {
    const { db, service } = setup();
    db.$queryRaw.mockResolvedValue([
      { total: 500_000n, paid: 200_000n, open: 2, overdue: 100_000n },
    ]);
    await expect(service.summary(AGENCY, NOW)).resolves.toEqual({
      outstandingPaise: 300_000,
      overduePaise: 100_000,
      openInvoices: 2,
      paidPaise: 200_000,
    });
  });

  it('summarises an agency with no invoices as zero', async () => {
    const { db, service } = setup();
    db.$queryRaw.mockResolvedValue([]);
    await expect(service.summary(AGENCY)).resolves.toEqual({
      outstandingPaise: 0,
      overduePaise: 0,
      openInvoices: 0,
      paidPaise: 0,
    });
  });
});

describe('PlatformBillingService.agencies', () => {
  it('returns an empty page without running the sums when there are no agencies', async () => {
    const { db, service } = setup();
    db.agency.findMany.mockResolvedValue([]);
    db.agency.count.mockResolvedValue(0);
    const page = await service.agencies(OPERATOR, {
      page: 1,
      pageSize: 10,
      q: 'zz',
    } as never);
    expect(page.items).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('marks who is invoiced for the current period and what each owes, with or without a subscription', async () => {
    const { db, service } = setup();
    db.agency.findMany.mockResolvedValue([
      {
        id: 'a1',
        code: 'AGY-0001',
        name: 'Deepa Staffing',
        subscription: {
          status: 'ACTIVE',
          pricePaise: 100_000,
          currentPeriodStart: START,
          currentPeriodEnd: END,
          plan: { name: 'Growth' },
        },
      },
      { id: 'a2', code: 'AGY-0002', name: 'No Plan', subscription: null },
    ]);
    db.agency.count.mockResolvedValue(2);
    db.$queryRaw.mockResolvedValue([{ agencyId: 'a1', outstanding: 118_000n }]);
    db.platformInvoice.findMany.mockResolvedValue([{ agencyId: 'a1' }]);
    const page = await service.agencies(OPERATOR, {
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.items[0]).toMatchObject({
      planName: 'Growth',
      currentPeriodInvoiced: true,
      outstandingPaise: 118_000,
      currentPeriodEnd: END.toISOString(),
    });
    expect(page.items[1]).toMatchObject({
      planName: null,
      subscriptionStatus: null,
      pricePaise: null,
      currentPeriodEnd: null,
      currentPeriodInvoiced: false,
      outstandingPaise: 0,
    });
  });

  it('skips the live-invoice lookup when nobody has a subscription', async () => {
    const { db, service } = setup();
    db.agency.findMany.mockResolvedValue([
      { id: 'a2', code: 'AGY-0002', name: 'No Plan', subscription: null },
    ]);
    db.agency.count.mockResolvedValue(1);
    db.$queryRaw.mockResolvedValue([]);
    await service.agencies(OPERATOR, { page: 1, pageSize: 10 } as never);
    expect(db.platformInvoice.findMany).not.toHaveBeenCalled();
  });
});

describe('PlatformBillingService.voidInvoice', () => {
  function locked(status: string, totalPaise = 118_000) {
    return { agencyId: AGENCY, status, totalPaise };
  }

  it('is 404 for an unknown invoice', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValueOnce(null);
    await expect(service.voidInvoice(OPERATOR, 'x', 'r', NOW)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses an invoice already void', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValueOnce(locked('VOID'));
    await expect(
      service.voidInvoice(OPERATOR, 'inv-1', 'r', NOW),
    ).rejects.toThrow(/already void/);
  });

  it('refuses while a live payment stands', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValueOnce(locked('ISSUED'));
    db.platformPayment.count.mockResolvedValue(1);
    await expect(
      service.voidInvoice(OPERATOR, 'inv-1', 'r', NOW),
    ).rejects.toThrow(/Reverse the payments/);
    expect(db.platformInvoice.update).not.toHaveBeenCalled();
  });

  it('voids, logs the reason and returns the invoice', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst
      .mockResolvedValueOnce(locked('ISSUED'))
      .mockResolvedValueOnce(
        invoiceRow({ status: 'VOID', voidReason: 'Wrong plan' }),
      );
    db.platformPayment.count.mockResolvedValue(0);
    const out = await service.voidInvoice(OPERATOR, 'inv-1', 'Wrong plan', NOW);
    expect(db.platformInvoice.update).toHaveBeenCalledWith({
      where: { id: 'inv-1' },
      data: expect.objectContaining({
        status: 'VOID',
        voidedById: 'op-1',
        voidReason: 'Wrong plan',
      }),
    });
    expect(db.platformTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'INVOICE_VOIDED',
        amountPaise: 118_000,
        note: 'Wrong plan',
      }),
    });
    expect(out.status).toBe('VOID');
  });
});

describe('PlatformBillingService.recordPayment', () => {
  const dto = {
    amountPaise: 50_000,
    receivedOn: '2026-11-10',
    method: 'BANK_TRANSFER',
    reference: 'UTR1',
  } as never;

  it('refuses a date in the future before it touches the invoice', async () => {
    const { db, service } = setup();
    await expect(
      service.recordPayment(
        OPERATOR,
        'inv-1',
        { amountPaise: 1, receivedOn: '2026-11-14', method: 'CASH' } as never,
        NOW,
      ),
    ).rejects.toThrow(/future/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a void invoice', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'VOID',
      totalPaise: 100,
    });
    await expect(
      service.recordPayment(OPERATOR, 'inv-1', dto, NOW),
    ).rejects.toThrow(/void/);
  });

  it('refuses an invoice paid in full', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 100_000,
    });
    db.platformPayment.aggregate.mockResolvedValue({
      _sum: { amountPaise: 100_000 },
    });
    await expect(
      service.recordPayment(OPERATOR, 'inv-1', dto, NOW),
    ).rejects.toThrow(/paid in full/);
  });

  it('refuses more than what is left and names the amount', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 100_000,
    });
    db.platformPayment.aggregate.mockResolvedValue({
      _sum: { amountPaise: 70_000 },
    });
    const err = await service
      .recordPayment(OPERATOR, 'inv-1', dto, NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toMatch(/only .*300.* left/);
    expect(db.platformPayment.create).not.toHaveBeenCalled();
  });

  it('records the part payment with the caller as recorder and logs it', async () => {
    const { db, service } = setup();
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 100_000,
    });
    db.platformPayment.aggregate.mockResolvedValue({
      _sum: { amountPaise: null },
    });
    db.platformPayment.create.mockResolvedValue({ id: 'pay-1' });
    db.platformPayment.findFirstOrThrow.mockResolvedValue(paymentRow());
    const out = await service.recordPayment(OPERATOR, 'inv-1', dto, NOW);
    expect(db.platformPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recordedById: 'op-1',
        agencyId: AGENCY,
        reference: 'UTR1',
        notes: null,
      }),
      select: { id: true },
    });
    expect(db.platformTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'PAYMENT_RECORDED',
        paymentId: 'pay-1',
        amountPaise: 50_000,
      }),
    });
    expect(out.id).toBe('pay-1');
  });
});

describe('PlatformBillingService.reversePayment', () => {
  it('is 404 for an unknown payment', async () => {
    const { db, service } = setup();
    db.platformPayment.findFirst.mockResolvedValue(null);
    await expect(
      service.reversePayment(OPERATOR, 'x', 'r', NOW),
    ).rejects.toThrow(/payment was not found/);
  });

  it('refuses a payment already reversed', async () => {
    const { db, service } = setup();
    db.platformPayment.findFirst.mockResolvedValue({ invoiceId: 'inv-1' });
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 1,
    });
    db.platformPayment.findFirstOrThrow.mockResolvedValue({
      agencyId: AGENCY,
      amountPaise: 5,
      reversedAt: NOW,
    });
    await expect(
      service.reversePayment(OPERATOR, 'pay-1', 'r', NOW),
    ).rejects.toThrow(/already reversed/);
    expect(db.platformPayment.update).not.toHaveBeenCalled();
  });

  it('reverses with the reason and logs the transaction', async () => {
    const { db, service } = setup();
    db.platformPayment.findFirst.mockResolvedValue({ invoiceId: 'inv-1' });
    db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 1,
    });
    db.platformPayment.findFirstOrThrow
      .mockResolvedValueOnce({
        agencyId: AGENCY,
        amountPaise: 5,
        reversedAt: null,
      })
      .mockResolvedValueOnce(
        paymentRow({ reversedAt: NOW, reversalReason: 'Bounced' }),
      );
    const out = await service.reversePayment(OPERATOR, 'pay-1', 'Bounced', NOW);
    expect(db.platformPayment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: {
        reversedAt: NOW,
        reversedById: 'op-1',
        reversalReason: 'Bounced',
      },
    });
    expect(db.platformTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'PAYMENT_REVERSED',
        note: 'Bounced',
      }),
    });
    expect(out.reversalReason).toBe('Bounced');
  });
});

describe('PlatformBillingService billing details and seller profile', () => {
  it('shows the legal name over the agency name and the place of supply only with a GSTIN', async () => {
    const { db, service } = setup();
    db.agency.findFirstOrThrow.mockResolvedValueOnce({
      name: 'Deepa Staffing',
      billingName: null,
      billingGstin: null,
      billingAddress: null,
    });
    await expect(service.details(AGENCY)).resolves.toEqual({
      name: 'Deepa Staffing',
      gstin: null,
      address: null,
      placeOfSupply: null,
    });
    db.agency.findFirstOrThrow.mockResolvedValueOnce({
      name: 'Deepa Staffing',
      billingName: 'Deepa LLP',
      billingGstin: '29ABCDE1234F1Z5',
      billingAddress: 'Bengaluru',
    });
    await expect(service.details(AGENCY)).resolves.toMatchObject({
      name: 'Deepa LLP',
      placeOfSupply: 'Karnataka (29)',
    });
  });

  it('refuses a GSTIN with no state code', async () => {
    const { db, service } = setup();
    await expect(
      service.updateDetails(AGENCY, 'u1', {
        gstin: '00ABCDE1234F1Z5',
      } as never),
    ).rejects.toThrow(/starts with 00/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('logs only the names of the fields that changed, never the values', async () => {
    const { db, service } = setup();
    db.agency.findFirstOrThrow
      .mockResolvedValueOnce({
        billingName: 'Old',
        billingGstin: '29ABCDE1234F1Z5',
        billingAddress: 'Same',
      })
      .mockResolvedValueOnce({
        name: 'A',
        billingName: 'New',
        billingGstin: '29ABCDE1234F1Z5',
        billingAddress: 'Same',
      });
    await service.updateDetails(AGENCY, 'u1', {
      name: 'New',
      gstin: '29ABCDE1234F1Z5',
      address: 'Same',
    } as never);
    expect(db.agencyBillingChange.create).toHaveBeenCalledWith({
      data: { agencyId: AGENCY, changedById: 'u1', fields: 'name' },
    });
  });

  it('writes no change row when nothing differs or a field is left out', async () => {
    const { db, service } = setup();
    db.agency.findFirstOrThrow.mockResolvedValue({
      name: 'A',
      billingName: 'Old',
      billingGstin: null,
      billingAddress: null,
    });
    await service.updateDetails(AGENCY, 'u1', { name: 'Old' } as never);
    expect(db.agencyBillingChange.create).not.toHaveBeenCalled();
  });

  it('reads an unset seller profile as all null', async () => {
    const { db, service } = setup();
    db.platformSellerProfile.findUnique.mockResolvedValue(null);
    await expect(service.sellerProfile(OPERATOR)).resolves.toEqual({
      legalName: null,
      gstin: null,
      address: null,
      sacCode: null,
      placeOfSupply: null,
    });
  });

  it('refuses a seller GSTIN with no state code', async () => {
    const { db, service } = setup();
    await expect(
      service.updateSellerProfile(OPERATOR, {
        legalName: 'P',
        gstin: '00ABCDE1234F1Z5',
        address: 'a',
      } as never),
    ).rejects.toThrow(BadRequestException);
    expect(db.platformSellerProfile.upsert).not.toHaveBeenCalled();
  });

  it('upserts the seller profile with the caller as updater and a null SAC when omitted', async () => {
    const { db, service } = setup();
    db.platformSellerProfile.findUnique.mockResolvedValue({
      legalName: 'P',
      gstin: '29ABCDE1234F1Z5',
      address: 'a',
      sacCode: null,
    });
    const out = await service.updateSellerProfile(OPERATOR, {
      legalName: 'P',
      gstin: '29ABCDE1234F1Z5',
      address: 'a',
    } as never);
    expect(db.platformSellerProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ sacCode: null, updatedById: 'op-1' }),
      }),
    );
    expect(out.placeOfSupply).toBe('Karnataka (29)');
  });
});
