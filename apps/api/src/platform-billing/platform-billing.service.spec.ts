import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  PLATFORM_AGENCY_ID,
  PLATFORM_INVOICE_DUE_DAYS,
  type PlatformInvoiceStatus,
} from '@fa/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, toDbDate } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { amountInWords } from '../invoices/amount-in-words.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformInvoiceNoticesService } from './platform-invoice-notices.service.js';
import { PlatformBillingService } from './platform-billing.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000a1';
const OTHER_AGENCY = '00000000-0000-4000-8000-0000000000a2';
const INVOICE = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PAYMENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const SUB = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const ME = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const PERIOD_START = new Date('2026-11-01T00:00:00.000Z');
const PERIOD_END = new Date('2026-12-01T00:00:00.000Z');
/** 11:30 India time on 11 Nov 2026. */
const NOW = new Date('2026-11-11T06:00:00.000Z');

const operator = {
  id: ME,
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const clientOwner = {
  id: ME,
  role: 'BOSS' as const,
  agencyId: AGENCY,
  platformAdmin: false,
};
const platformOwnerNoFlag = {
  id: ME,
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: false,
};
const manager = {
  id: ME,
  role: 'MANAGER' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const teamLead = {
  id: ME,
  role: 'TL' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const outsiders = [
  ['an agency Owner', clientOwner],
  ['a platform Owner without the operator flag', platformOwnerNoFlag],
  ['a Manager', manager],
  ['a TL', teamLead],
] as const;

/** The first argument of a recorded call; fails when the call never happened. */
function argOf<T>(mock: { mock: { calls: unknown[][] } }, call = 0): T {
  const args = mock.mock.calls[call];
  if (!args) throw new Error(`call ${call} was not made`);
  return args[0] as T;
}

type Mock = ReturnType<typeof vi.fn>;

/** One object plays the PrismaService and its transaction client, so a `where` is asserted in one place. */
function build() {
  const db = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    agency: {
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    agencyBillingChange: { create: vi.fn() },
    agencySubscription: { findFirst: vi.fn() },
    platformCreditNote: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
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
      aggregate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    platformSellerProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    platformTransaction: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  };
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  db.$queryRaw.mockResolvedValue([]);
  const notices = { issued: vi.fn().mockResolvedValue(undefined) };
  const service = new PlatformBillingService(
    db as unknown as PrismaService,
    notices as unknown as PlatformInvoiceNoticesService,
  );
  return { db, notices, service };
}

/** The text of a tagged-template `$queryRaw` call, with `?` for each value. */
function sqlOf(mock: Mock, call = 0): string {
  const strings = mock.mock.calls[call]?.[0] as readonly string[];
  return strings.join('?');
}
function valuesOf(mock: Mock, call = 0): unknown[] {
  return (mock.mock.calls[call] ?? []).slice(1);
}
function rawCallWith(mock: Mock, needle: string): unknown[] {
  const call = mock.mock.calls.find((c) =>
    (c[0] as readonly string[]).join('?').includes(needle),
  );
  if (!call) throw new Error(`no raw query with ${needle}`);
  return call as unknown[];
}

type RowOptions = {
  status?: PlatformInvoiceStatus;
  totalPaise?: number;
  dueDate?: string;
  payments?: number[];
  issuedBy?: { name: string } | null;
};
/** A `platform_invoices` row as `INVOICE_SELECT` returns it. */
function invoiceRow(options: RowOptions = {}) {
  return {
    id: INVOICE,
    code: 1,
    number: 'SUB/26-27/0001',
    agencyId: AGENCY,
    planName: 'Growth',
    interval: 'MONTHLY' as const,
    periodStart: PERIOD_START,
    periodEnd: PERIOD_END,
    invoiceDate: toDbDate('2026-11-11'),
    dueDate: toDbDate(options.dueDate ?? '2026-11-26'),
    sellerName: 'First Attempt',
    sellerGstin: '27AAPFU0939F1ZV',
    sellerAddress: '12 Test Road, Pune',
    sellerPan: 'AAPFU0939F',
    sacCode: '998431',
    placeOfSupply: 'Maharashtra (27)',
    buyerName: 'Deepa Staffing',
    buyerGstin: null,
    buyerAddress: null,
    interState: false,
    subtotalPaise: 100000,
    gstRatePercent: 18,
    cgstPaise: 9000,
    sgstPaise: 9000,
    igstPaise: 0,
    totalPaise: options.totalPaise ?? 118000,
    totalInWords: 'Rupees One Thousand One Hundred Eighty Only',
    status: options.status ?? ('ISSUED' as const),
    voidedAt: null,
    voidReason: null,
    createdAt: new Date('2026-11-11T05:00:00.000Z'),
    agency: { name: 'Deepa Staffing' },
    issuedBy:
      options.issuedBy === undefined ? { name: 'Deepa' } : options.issuedBy,
    payments: (options.payments ?? []).map((amountPaise) => ({ amountPaise })),
  };
}

function paymentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PAYMENT,
    code: 1,
    invoiceId: INVOICE,
    agencyId: AGENCY,
    amountPaise: 50000,
    receivedOn: toDbDate('2026-11-10'),
    method: 'BANK_TRANSFER' as const,
    reference: null,
    notes: null,
    reversedAt: null,
    reversalReason: null,
    createdAt: new Date('2026-11-11T05:00:00.000Z'),
    invoice: { number: 'SUB/26-27/0001' },
    agency: { name: 'Deepa Staffing' },
    recordedBy: { name: 'Deepa' },
    ...overrides,
  };
}

type SubOptions = {
  status?: string;
  pricePaise?: number;
  billingName?: string | null;
  billingGstin?: string | null;
  billingAddress?: string | null;
};
function subRow(options: SubOptions = {}) {
  return {
    id: SUB,
    status: options.status ?? 'ACTIVE',
    interval: 'MONTHLY' as const,
    pricePaise: options.pricePaise ?? 100000,
    currentPeriodStart: PERIOD_START,
    currentPeriodEnd: PERIOD_END,
    plan: { name: 'Growth' },
    agency: {
      name: 'Deepa Staffing',
      billingName:
        options.billingName === undefined ? null : options.billingName,
      billingGstin:
        options.billingGstin === undefined ? null : options.billingGstin,
      billingAddress:
        options.billingAddress === undefined ? null : options.billingAddress,
    },
  };
}

const SELLER = {
  gstin: '27AAPFU0939F1ZV',
  legalName: 'First Attempt',
  address: '12 Test Road, Pune',
  sacCode: '998431',
};

afterEach(() => vi.useRealTimers());

describe('PlatformBillingService.issueForPeriod', () => {
  /** A subscription that can be billed, with a seller profile and a counter row. */
  function ready(
    h: ReturnType<typeof build>,
    options: SubOptions = {},
    seller: typeof SELLER | null = SELLER,
    seq = 1,
  ) {
    h.db.agencySubscription.findFirst.mockResolvedValue(subRow(options));
    h.db.platformInvoice.findFirst.mockResolvedValue(null);
    h.db.platformSellerProfile.findUnique.mockResolvedValue(seller);
    h.db.platformInvoice.create.mockResolvedValue({ id: INVOICE });
    h.db.platformInvoice.findFirstOrThrow.mockResolvedValue(invoiceRow());
    h.db.$queryRaw.mockImplementation(async (strings: readonly string[]) =>
      strings.join('?').includes('platform_invoice_series')
        ? [{ lastSeq: seq }]
        : [],
    );
  }

  it('returns the live invoice of the period and creates nothing', async () => {
    const h = build();
    h.db.agencySubscription.findFirst.mockResolvedValue(subRow());
    h.db.platformInvoice.findFirst.mockResolvedValue(invoiceRow());

    const out = await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(out.created).toBe(false);
    expect(out.invoice.number).toBe('SUB/26-27/0001');
    expect(h.db.agencySubscription.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { agencyId: AGENCY },
    });
    expect(h.db.platformInvoice.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        agencyId: AGENCY,
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        status: 'ISSUED',
      },
    });
    expect(sqlOf(h.db.$queryRaw)).toContain('"agency_subscriptions"');
    expect(sqlOf(h.db.$queryRaw)).toContain('FOR UPDATE');
    expect(valuesOf(h.db.$queryRaw)).toEqual([AGENCY]);
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
    expect(h.db.platformTransaction.create).not.toHaveBeenCalled();
    expect(h.notices.issued).not.toHaveBeenCalled();
  });

  it('returns the live invoice even when the subscription is no longer active', async () => {
    const h = build();
    h.db.agencySubscription.findFirst.mockResolvedValue(
      subRow({ status: 'CANCELED' }),
    );
    h.db.platformInvoice.findFirst.mockResolvedValue(invoiceRow());

    const out = await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(out.created).toBe(false);
    expect(h.notices.issued).not.toHaveBeenCalled();
  });

  it('is 404 when the agency has no subscription', async () => {
    const h = build();
    h.db.agencySubscription.findFirst.mockResolvedValue(null);

    const error = await h.service
      .issueForPeriod(AGENCY, ME, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      'This agency has no subscription.',
    );
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
  });

  it('is 409 on a free trial', async () => {
    const h = build();
    h.db.agencySubscription.findFirst.mockResolvedValue(
      subRow({ status: 'TRIALING' }),
    );
    h.db.platformInvoice.findFirst.mockResolvedValue(null);

    const error = await h.service
      .issueForPeriod(AGENCY, ME, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'The agency is on its free trial, so there is nothing to bill yet.',
    );
  });

  it.each(['PAST_DUE', 'CANCELED'])(
    'is 409 when the subscription is %s',
    async (status) => {
      const h = build();
      h.db.agencySubscription.findFirst.mockResolvedValue(subRow({ status }));
      h.db.platformInvoice.findFirst.mockResolvedValue(null);

      const error = await h.service
        .issueForPeriod(AGENCY, ME, NOW)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        'The subscription is not active, so there is nothing to bill.',
      );
    },
  );

  it.each([0, -1])('is 409 when the period costs %i paise', async (price) => {
    const h = build();
    ready(h, { pricePaise: price });

    const error = await h.service
      .issueForPeriod(AGENCY, ME, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'This period costs nothing, so there is nothing to bill.',
    );
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
  });

  it('is 409 without seller details, and reads the platform profile', async () => {
    const h = build();
    ready(h, {}, null);

    const error = await h.service
      .issueForPeriod(AGENCY, ME, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'Set the seller details in Platform billing before issuing platform invoices.',
    );
    expect(
      h.db.platformSellerProfile.findUnique.mock.calls[0]?.[0],
    ).toMatchObject({ where: { agencyId: PLATFORM_AGENCY_ID } });
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
  });

  it('is 409 when a GSTIN has no state code', async () => {
    const h = build();
    ready(h, { billingGstin: '00AAPFU0939F1ZV' });

    const error = await h.service
      .issueForPeriod(AGENCY, ME, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'The seller GSTIN or the agency billing GSTIN does not start with a GST state code.',
    );
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
  });

  it('writes a within-state invoice with CGST and SGST, its transaction row and notifies once', async () => {
    const h = build();
    ready(h, { billingGstin: '27AABCU9603R1ZX' });

    const out = await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(out.created).toBe(true);
    expect(h.db.platformInvoice.create).toHaveBeenCalledTimes(1);
    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toEqual({
      data: {
        financialYear: '2026-27',
        seq: 1,
        number: 'SUB/26-27/0001',
        agencyId: AGENCY,
        subscriptionId: SUB,
        planName: 'Growth',
        interval: 'MONTHLY',
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        invoiceDate: toDbDate('2026-11-11'),
        dueDate: toDbDate(addDays('2026-11-11', PLATFORM_INVOICE_DUE_DAYS)),
        sellerName: 'First Attempt',
        sellerGstin: '27AAPFU0939F1ZV',
        sellerAddress: '12 Test Road, Pune',
        sellerPan: 'AAPFU0939F',
        sacCode: '998431',
        placeOfSupply: 'Maharashtra (27)',
        buyerName: 'Deepa Staffing',
        buyerGstin: '27AABCU9603R1ZX',
        buyerAddress: null,
        interState: false,
        subtotalPaise: 100000,
        gstRatePercent: 18,
        cgstPaise: 9000,
        sgstPaise: 9000,
        igstPaise: 0,
        totalPaise: 118000,
        totalInWords: amountInWords(118000),
        issuedById: ME,
      },
      select: { id: true },
    });
    expect(h.db.platformTransaction.create.mock.calls[0]?.[0]).toEqual({
      data: {
        agencyId: AGENCY,
        kind: 'INVOICE_ISSUED',
        invoiceId: INVOICE,
        amountPaise: 118000,
        actorId: ME,
      },
    });
    expect(h.notices.issued).toHaveBeenCalledTimes(1);
    expect(h.notices.issued).toHaveBeenCalledWith(out.invoice);
  });

  it('puts all the tax in IGST between states', async () => {
    const h = build();
    ready(h, { billingGstin: '29AABCU9603R1ZX' });

    await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        interState: true,
        placeOfSupply: 'Karnataka (29)',
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 18000,
        totalPaise: 118000,
      },
    });
  });

  it('treats an agency with no GSTIN as in the seller state', async () => {
    const h = build();
    ready(h);

    await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        buyerGstin: null,
        interState: false,
        placeOfSupply: 'Maharashtra (27)',
        cgstPaise: 9000,
        sgstPaise: 9000,
        igstPaise: 0,
      },
    });
  });

  it('stores a null issuer and a null actor when the system issues it', async () => {
    const h = build();
    ready(h);
    h.db.platformInvoice.findFirstOrThrow.mockResolvedValue(
      invoiceRow({ issuedBy: null }),
    );

    const out = await h.service.issueForPeriod(AGENCY, null, NOW);

    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: { issuedById: null },
    });
    expect(h.db.platformTransaction.create.mock.calls[0]?.[0]).toMatchObject({
      data: { actorId: null, kind: 'INVOICE_ISSUED' },
    });
    expect(out.invoice.issuedByName).toBeNull();
    expect(h.notices.issued).toHaveBeenCalledTimes(1);
  });

  it('names the buyer by billing name, falling back to the agency name', async () => {
    const withName = build();
    ready(withName, { billingName: 'Deepa Legal' });
    await withName.service.issueForPeriod(AGENCY, ME, NOW);
    expect(withName.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject(
      {
        data: { buyerName: 'Deepa Legal' },
      },
    );

    const without = build();
    ready(without, { billingName: null });
    await without.service.issueForPeriod(AGENCY, ME, NOW);
    expect(without.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: { buyerName: 'Deepa Staffing' },
    });
  });

  it('dates the invoice by the India day, and the due day crosses the month end', async () => {
    const h = build();
    ready(h);
    // 01:30 on 29 Nov in India, still 28 Nov in UTC.
    const now = new Date('2026-11-28T20:00:00.000Z');

    await h.service.issueForPeriod(AGENCY, ME, now);

    const data = argOf<{
      data: { invoiceDate: Date; dueDate: Date };
    }>(h.db.platformInvoice.create).data;
    expect(data.invoiceDate).toEqual(toDbDate('2026-11-29'));
    expect(data.dueDate).toEqual(
      toDbDate(addDays('2026-11-29', PLATFORM_INVOICE_DUE_DAYS)),
    );
    expect(
      addDays('2026-11-29', PLATFORM_INVOICE_DUE_DAYS) > '2026-12-01',
    ).toBe(true);
  });

  it('starts a new financial year on 1 April India time and asks that year for its number', async () => {
    const h = build();
    ready(h, {}, SELLER, 1);
    // 31 Mar 19:00 UTC is already 1 Apr, 00:30 in India.
    const now = new Date('2027-03-31T19:00:00.000Z');

    await h.service.issueForPeriod(AGENCY, ME, now);

    const call = rawCallWith(h.db.$queryRaw, 'platform_invoice_series');
    expect(call.slice(1)).toEqual(['2027-28']);
    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: { financialYear: '2027-28', seq: 1, number: 'SUB/27-28/0001' },
    });
  });

  it('uses the counter number for the invoice number', async () => {
    const h = build();
    ready(h, {}, SELLER, 42);

    await h.service.issueForPeriod(AGENCY, ME, NOW);

    expect(h.db.platformInvoice.create.mock.calls[0]?.[0]).toMatchObject({
      data: { seq: 42, number: 'SUB/26-27/0042' },
    });
  });

  it('throws when the counter returns no number and writes no invoice', async () => {
    const h = build();
    ready(h);
    h.db.$queryRaw.mockResolvedValue([]);

    await expect(h.service.issueForPeriod(AGENCY, ME, NOW)).rejects.toThrow(
      'The platform invoice counter returned no number.',
    );
    expect(h.db.platformInvoice.create).not.toHaveBeenCalled();
    expect(h.notices.issued).not.toHaveBeenCalled();
  });
});

describe('PlatformBillingService.issue', () => {
  it.each(outsiders)(
    'is 403 for %s before any query',
    async (_name, caller) => {
      const h = build();

      await expect(h.service.issue(caller, AGENCY, NOW)).rejects.toThrow(
        ForbiddenException,
      );
      expect(h.db.$transaction).not.toHaveBeenCalled();
      expect(h.db.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it('bills for the platform operator, named as the issuer', async () => {
    const h = build();
    const spy = vi
      .spyOn(h.service, 'issueForPeriod')
      .mockResolvedValue({ created: false } as never);

    await h.service.issue(operator, AGENCY, NOW);

    expect(spy).toHaveBeenCalledWith(AGENCY, ME, NOW);
  });
});

describe('PlatformBillingService.creditUnusedIn', () => {
  const sub = {
    id: SUB,
    agencyId: AGENCY,
    periodStart: PERIOD_START,
    periodEnd: PERIOD_END,
  };
  const creditNow = new Date('2026-11-11T00:00:00.000Z');
  const live = (interState = false, creditNotes: { id: string }[] = []) => ({
    id: INVOICE,
    number: 'SUB/26-27/0001',
    subtotalPaise: 100000,
    interState,
    creditNotes,
  });

  it('is 0 when the period has no live invoice, looking up exactly that period', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(null);

    const out = await h.service.creditUnusedIn(
      h.db as never,
      sub,
      ME,
      creditNow,
    );

    expect(out).toBe(0);
    expect(h.db.platformInvoice.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        agencyId: AGENCY,
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        status: 'ISSUED',
      },
    });
    expect(h.db.platformCreditNote.create).not.toHaveBeenCalled();
  });

  it('is 0 when the invoice already has a credit note', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(
      live(false, [{ id: 'x' }]),
    );

    expect(
      await h.service.creditUnusedIn(h.db as never, sub, ME, creditNow),
    ).toBe(0);
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
    expect(h.db.platformCreditNote.create).not.toHaveBeenCalled();
  });

  it('is 0 when no day is left, without taking a number', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(live());

    expect(
      await h.service.creditUnusedIn(h.db as never, sub, ME, PERIOD_END),
    ).toBe(0);
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
    expect(h.db.platformCreditNote.create).not.toHaveBeenCalled();
  });

  it('writes a note for the unused days with CGST and SGST and returns its total', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(live(false));
    h.db.$queryRaw.mockResolvedValue([{ lastSeq: 7 }]);

    const total = await h.service.creditUnusedIn(
      h.db as never,
      sub,
      ME,
      creditNow,
    );

    // 20 of 30 days unused: floor(100000 * 20 / 30) = 66666, tax 2 x 6000.
    expect(total).toBe(78666);
    expect(sqlOf(h.db.$queryRaw)).toContain('platform_credit_note_series');
    expect(valuesOf(h.db.$queryRaw)).toEqual(['2026-27']);
    expect(h.db.platformCreditNote.create.mock.calls[0]?.[0]).toEqual({
      data: {
        financialYear: '2026-27',
        seq: 7,
        number: 'SCN/26-27/0007',
        agencyId: AGENCY,
        subscriptionId: SUB,
        invoiceId: INVOICE,
        noteDate: toDbDate('2026-11-11'),
        unusedDays: 20,
        totalDays: 30,
        subtotalPaise: 66666,
        cgstPaise: 6000,
        sgstPaise: 6000,
        igstPaise: 0,
        totalPaise: 78666,
        totalInWords: amountInWords(78666),
        reason: 'Plan upgrade: 20 of 30 days of SUB/26-27/0001 unused.',
        createdById: ME,
      },
    });
  });

  it('follows the invoice: IGST on an inter-state invoice, and a null creator for the system', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(live(true));
    h.db.$queryRaw.mockResolvedValue([{ lastSeq: 1 }]);

    const total = await h.service.creditUnusedIn(
      h.db as never,
      sub,
      null,
      creditNow,
    );

    expect(total).toBe(78666);
    expect(h.db.platformCreditNote.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 12000,
        createdById: null,
      },
    });
  });

  it('dates the note by the India day', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(live());
    h.db.$queryRaw.mockResolvedValue([{ lastSeq: 1 }]);

    // 19:00 UTC on 10 Nov is 00:30 on 11 Nov in India.
    await h.service.creditUnusedIn(
      h.db as never,
      sub,
      ME,
      new Date('2026-11-10T19:00:00.000Z'),
    );

    expect(h.db.platformCreditNote.create.mock.calls[0]?.[0]).toMatchObject({
      data: { noteDate: toDbDate('2026-11-11') },
    });
  });

  it('throws when the credit note counter returns no number', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(live());
    h.db.$queryRaw.mockResolvedValue([]);

    await expect(
      h.service.creditUnusedIn(h.db as never, sub, ME, creditNow),
    ).rejects.toThrow('The credit note counter returned no number.');
    expect(h.db.platformCreditNote.create).not.toHaveBeenCalled();
  });
});

describe('PlatformBillingService credit note lists', () => {
  const noteRow = (code: number) => ({
    id: 'n1',
    code,
    number: 'SCN/26-27/0001',
    agencyId: AGENCY,
    agency: { name: 'Deepa Staffing' },
    invoiceId: INVOICE,
    invoice: { number: 'SUB/26-27/0001' },
    noteDate: toDbDate('2026-11-11'),
    unusedDays: 20,
    totalDays: 30,
    subtotalPaise: 66666,
    cgstPaise: 6000,
    sgstPaise: 6000,
    igstPaise: 0,
    totalPaise: 78666,
    totalInWords: 'x',
    reason: 'r',
    createdAt: new Date('2026-11-11T05:00:00.000Z'),
  });

  it('ANDs the scope with the agency filter so a scoped caller cannot widen it', async () => {
    const h = build();
    h.db.platformCreditNote.findMany.mockResolvedValue([]);
    h.db.platformCreditNote.count.mockResolvedValue(0);

    await h.service.listCreditNotes(
      { agencyId: AGENCY },
      { page: 2, pageSize: 10, agencyId: OTHER_AGENCY },
    );

    const where = { AND: [{ agencyId: AGENCY }, { agencyId: OTHER_AGENCY }] };
    expect(h.db.platformCreditNote.findMany.mock.calls[0]?.[0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(h.db.platformCreditNote.count).toHaveBeenCalledWith({ where });
    expect(h.db.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
  });

  it('adds nothing but the scope when there is no agency filter', async () => {
    const h = build();
    h.db.platformCreditNote.findMany.mockResolvedValue([]);
    h.db.platformCreditNote.count.mockResolvedValue(0);

    await h.service.listCreditNotes({}, { page: 1, pageSize: 20 });

    expect(h.db.platformCreditNote.count).toHaveBeenCalledWith({
      where: { AND: [{}] },
    });
  });

  it('maps rows to a PCN code, the page and the total', async () => {
    const h = build();
    h.db.platformCreditNote.findMany.mockResolvedValue([
      noteRow(7),
      noteRow(12345),
    ]);
    h.db.platformCreditNote.count.mockResolvedValue(42);

    const page = await h.service.listCreditNotes(
      { agencyId: AGENCY },
      { page: 3, pageSize: 2 },
    );

    expect(page.items.map((i) => i.code)).toEqual(['PCN-0007', 'PCN-12345']);
    expect(page.items[0]).toMatchObject({
      agencyName: 'Deepa Staffing',
      invoiceNumber: 'SUB/26-27/0001',
      noteDate: '2026-11-11',
      createdAt: '2026-11-11T05:00:00.000Z',
    });
    expect([page.total, page.page, page.pageSize]).toEqual([42, 3, 2]);
  });

  it('returns an empty page when the page is past the end', async () => {
    const h = build();
    h.db.platformCreditNote.findMany.mockResolvedValue([]);
    h.db.platformCreditNote.count.mockResolvedValue(3);

    const page = await h.service.listCreditNotes({}, { page: 9, pageSize: 20 });

    expect(page).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
  });

  it.each(outsiders)('listAllCreditNotes is 403 for %s', async (_n, caller) => {
    const h = build();

    await expect(
      h.service.listAllCreditNotes(caller, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(ForbiddenException);
    expect(h.db.platformCreditNote.findMany).not.toHaveBeenCalled();
  });

  it('listAllCreditNotes reads every agency for the operator', async () => {
    const h = build();
    h.db.platformCreditNote.findMany.mockResolvedValue([]);
    h.db.platformCreditNote.count.mockResolvedValue(0);

    await h.service.listAllCreditNotes(operator, {
      page: 1,
      pageSize: 20,
      agencyId: AGENCY,
    });

    expect(h.db.platformCreditNote.count).toHaveBeenCalledWith({
      where: { AND: [{}, { agencyId: AGENCY }] },
    });
  });
});

describe('PlatformBillingService invoice reads', () => {
  it('filters by status and a case-insensitive search of number or agency name', async () => {
    const h = build();
    h.db.platformInvoice.findMany.mockResolvedValue([]);
    h.db.platformInvoice.count.mockResolvedValue(0);

    await h.service.listInvoices(
      { agencyId: AGENCY },
      { page: 1, pageSize: 20, status: 'ISSUED', q: 'deep' },
      NOW,
    );

    const contains = { contains: 'deep', mode: 'insensitive' };
    const where = {
      AND: [
        { agencyId: AGENCY },
        { status: 'ISSUED' },
        { OR: [{ number: contains }, { agency: { name: contains } }] },
      ],
    };
    expect(h.db.platformInvoice.findMany.mock.calls[0]?.[0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 20,
    });
    expect(h.db.platformInvoice.count).toHaveBeenCalledWith({ where });
    expect(h.db.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
  });

  it('adds only the scope when no filter is given', async () => {
    const h = build();
    h.db.platformInvoice.findMany.mockResolvedValue([]);
    h.db.platformInvoice.count.mockResolvedValue(0);

    await h.service.listInvoices(
      { agencyId: AGENCY },
      { page: 1, pageSize: 20 },
    );

    expect(h.db.platformInvoice.count).toHaveBeenCalledWith({
      where: { AND: [{ agencyId: AGENCY }] },
    });
  });

  it('works out standing and what is owed on the India day it is asked', async () => {
    const h = build();
    h.db.platformInvoice.findMany.mockResolvedValue([
      invoiceRow({ dueDate: '2026-11-26', payments: [50000] }),
      invoiceRow({ dueDate: '2026-11-27', payments: [50000] }),
      invoiceRow({ dueDate: '2026-11-26', payments: [118000] }),
      invoiceRow({ dueDate: '2026-11-26', status: 'VOID' }),
    ]);
    h.db.platformInvoice.count.mockResolvedValue(4);
    // 01:30 on 27 Nov in India, still 26 Nov in UTC.
    const now = new Date('2026-11-26T20:00:00.000Z');

    const page = await h.service.listInvoices(
      {},
      { page: 1, pageSize: 20 },
      now,
    );

    expect(page.items.map((i) => i.standing)).toEqual([
      'OVERDUE',
      'PART_PAID',
      'PAID',
      'VOID',
    ]);
    expect(page.items.map((i) => i.outstandingPaise)).toEqual([
      68000, 68000, 0, 0,
    ]);
    expect(page.items[0]).toMatchObject({
      paidPaise: 50000,
      totalPaise: 118000,
    });
    expect([page.total, page.page, page.pageSize]).toEqual([4, 1, 20]);
  });

  it('listAllInvoices is 403 for outsiders and unscoped for the operator', async () => {
    const h = build();
    h.db.platformInvoice.findMany.mockResolvedValue([]);
    h.db.platformInvoice.count.mockResolvedValue(0);

    for (const [, caller] of outsiders) {
      await expect(
        h.service.listAllInvoices(caller, { page: 1, pageSize: 20 }),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(h.db.platformInvoice.findMany).not.toHaveBeenCalled();

    await h.service.listAllInvoices(operator, { page: 1, pageSize: 20 });
    expect(h.db.platformInvoice.count).toHaveBeenCalledWith({
      where: { AND: [{}] },
    });
  });

  it('is 404 for an invoice outside the scope', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(null);

    const error = await h.service
      .getInvoice({ agencyId: AGENCY }, INVOICE, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      'This invoice was not found.',
    );
    expect(h.db.platformInvoice.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { AND: [{ id: INVOICE }, { agencyId: AGENCY }] },
    });
  });

  it('sums only the live payments of the invoice it reads', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(
      invoiceRow({ payments: [20000, 30000] }),
    );

    const out = await h.service.getInvoice({ agencyId: AGENCY }, INVOICE, NOW);

    expect(out.paidPaise).toBe(50000);
    expect(out.outstandingPaise).toBe(68000);
    expect(out.issuedByName).toBe('Deepa');
    const { select } = argOf<{ select: { payments: { where: unknown } } }>(
      h.db.platformInvoice.findFirst,
    );
    expect(select.payments.where).toEqual({ reversedAt: null });
  });

  it.each(outsiders)('getAnyInvoice is 403 for %s', async (_n, caller) => {
    const h = build();

    await expect(h.service.getAnyInvoice(caller, INVOICE)).rejects.toThrow(
      ForbiddenException,
    );
    expect(h.db.platformInvoice.findFirst).not.toHaveBeenCalled();
  });

  it('getAnyInvoice reads unscoped for the operator', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(invoiceRow());

    await h.service.getAnyInvoice(operator, INVOICE);

    expect(h.db.platformInvoice.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { AND: [{ id: INVOICE }, {}] },
    });
  });
});

describe('PlatformBillingService payment and transaction lists', () => {
  it('searches payments by reference or invoice number within the scope', async () => {
    const h = build();
    h.db.platformPayment.findMany.mockResolvedValue([
      paymentRow(),
      paymentRow({ reversedAt: new Date('2026-11-12T05:00:00.000Z') }),
    ]);
    h.db.platformPayment.count.mockResolvedValue(2);

    const page = await h.service.listPayments(
      { agencyId: AGENCY },
      { page: 1, pageSize: 20, q: 'UTR1' },
    );

    const contains = { contains: 'UTR1', mode: 'insensitive' };
    const where = {
      AND: [
        { agencyId: AGENCY },
        { OR: [{ reference: contains }, { invoice: { number: contains } }] },
      ],
    };
    expect(h.db.platformPayment.findMany.mock.calls[0]?.[0]).toMatchObject({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    expect(h.db.platformPayment.count).toHaveBeenCalledWith({ where });
    expect(page.items[0]).toMatchObject({
      invoiceNumber: 'SUB/26-27/0001',
      agencyName: 'Deepa Staffing',
      recordedByName: 'Deepa',
      receivedOn: '2026-11-10',
      reversedAt: null,
    });
    expect(page.items[1]?.reversedAt).toBe('2026-11-12T05:00:00.000Z');
  });

  it('ANDs the agency filter with the scope', async () => {
    const h = build();
    h.db.platformPayment.findMany.mockResolvedValue([]);
    h.db.platformPayment.count.mockResolvedValue(0);

    await h.service.listPayments(
      { agencyId: AGENCY },
      { page: 1, pageSize: 20, agencyId: OTHER_AGENCY },
    );

    expect(h.db.platformPayment.count).toHaveBeenCalledWith({
      where: { AND: [{ agencyId: AGENCY }, { agencyId: OTHER_AGENCY }] },
    });
  });

  it.each(outsiders)('listAllPayments is 403 for %s', async (_n, caller) => {
    const h = build();

    await expect(
      h.service.listAllPayments(caller, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(ForbiddenException);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('listAllPayments is unscoped for the operator', async () => {
    const h = build();
    h.db.platformPayment.findMany.mockResolvedValue([]);
    h.db.platformPayment.count.mockResolvedValue(0);

    await h.service.listAllPayments(operator, { page: 1, pageSize: 20 });

    expect(h.db.platformPayment.count).toHaveBeenCalledWith({
      where: { AND: [{}] },
    });
  });

  const txRow = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    kind: 'INVOICE_ISSUED' as const,
    agencyId: AGENCY,
    invoiceId: INVOICE,
    amountPaise: 118000,
    note: null,
    createdAt: new Date('2026-11-11T05:00:00.000Z'),
    agency: { name: 'Deepa Staffing' },
    invoice: { number: 'SUB/26-27/0001' },
    payment: null,
    actor: null,
    ...overrides,
  });

  it('maps a missing payment and a missing actor to null', async () => {
    const h = build();
    h.db.platformTransaction.findMany.mockResolvedValue([
      txRow(),
      txRow({
        kind: 'PAYMENT_RECORDED',
        payment: { code: 'PAY-1' },
        actor: { name: 'Deepa' },
      }),
    ]);
    h.db.platformTransaction.count.mockResolvedValue(2);

    const page = await h.service.listTransactions(
      { agencyId: AGENCY },
      { page: 1, pageSize: 20 },
    );

    expect(page.items[0]).toMatchObject({ paymentCode: null, actorName: null });
    expect(page.items[1]).toMatchObject({
      paymentCode: 'PAY-1',
      actorName: 'Deepa',
    });
    expect(h.db.platformTransaction.count).toHaveBeenCalledWith({
      where: { AND: [{ agencyId: AGENCY }] },
    });
  });

  it.each(outsiders)(
    'listAllTransactions is 403 for %s',
    async (_n, caller) => {
      const h = build();

      await expect(
        h.service.listAllTransactions(caller, { page: 1, pageSize: 20 }),
      ).rejects.toThrow(ForbiddenException);
      expect(h.db.platformTransaction.findMany).not.toHaveBeenCalled();
    },
  );

  it('listAllTransactions passes the agency filter through for the operator', async () => {
    const h = build();
    h.db.platformTransaction.findMany.mockResolvedValue([]);
    h.db.platformTransaction.count.mockResolvedValue(0);

    await h.service.listAllTransactions(operator, {
      page: 1,
      pageSize: 20,
      agencyId: AGENCY,
    });

    expect(h.db.platformTransaction.count).toHaveBeenCalledWith({
      where: { AND: [{}, { agencyId: AGENCY }] },
    });
  });
});

describe('PlatformBillingService.summary', () => {
  it('is all zeros when the agency has no live invoice', async () => {
    const h = build();
    h.db.$queryRaw.mockResolvedValue([]);

    expect(await h.service.summary(AGENCY, NOW)).toEqual({
      outstandingPaise: 0,
      overduePaise: 0,
      openInvoices: 0,
      paidPaise: 0,
    });
  });

  it('turns the bigint sums into paise and owed = total less paid', async () => {
    const h = build();
    h.db.$queryRaw.mockResolvedValue([
      { total: 118000n, paid: 50000n, open: 1, overdue: 68000n },
    ]);
    // 01:30 on 27 Nov in India, still 26 Nov in UTC.
    const now = new Date('2026-11-26T20:00:00.000Z');

    expect(await h.service.summary(AGENCY, now)).toEqual({
      outstandingPaise: 68000,
      overduePaise: 68000,
      openInvoices: 1,
      paidPaise: 50000,
    });
    const sql = sqlOf(h.db.$queryRaw);
    expect(sql).toContain(`i."agencyId" = ?`);
    expect(sql).toContain(`i."status" = 'ISSUED'`);
    expect(sql).toContain(`x."reversedAt" IS NULL`);
    expect(valuesOf(h.db.$queryRaw)).toEqual(['2026-11-27', AGENCY]);
  });
});

describe('PlatformBillingService.agencies', () => {
  const query = { page: 1, pageSize: 20 };
  const agencyRow = (id: string, subscription: unknown) => ({
    id,
    code: 1,
    name: `Deepa ${id.slice(-2)}`,
    subscription,
  });
  const subscription = {
    status: 'ACTIVE',
    pricePaise: 100000,
    currentPeriodStart: PERIOD_START,
    currentPeriodEnd: PERIOD_END,
    plan: { name: 'Growth' },
  };

  it.each(outsiders)('is 403 for %s', async (_n, caller) => {
    const h = build();

    await expect(h.service.agencies(caller, query)).rejects.toThrow(
      ForbiddenException,
    );
    expect(h.db.agency.findMany).not.toHaveBeenCalled();
  });

  it('always hides archived agencies and adds an insensitive name search', async () => {
    const h = build();
    h.db.agency.findMany.mockResolvedValue([]);
    h.db.agency.count.mockResolvedValue(0);

    await h.service.agencies(operator, { ...query, q: 'deep' });
    await h.service.agencies(operator, query);

    expect(h.db.agency.count.mock.calls[0]?.[0]).toEqual({
      where: {
        archivedAt: null,
        name: { contains: 'deep', mode: 'insensitive' },
      },
    });
    expect(h.db.agency.count.mock.calls[1]?.[0]).toEqual({
      where: { archivedAt: null },
    });
    expect(h.db.agency.findMany.mock.calls[0]?.[0]).toMatchObject({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  });

  it('skips the sums and invoice queries when the page is empty', async () => {
    const h = build();
    h.db.agency.findMany.mockResolvedValue([]);
    h.db.agency.count.mockResolvedValue(5);

    const page = await h.service.agencies(operator, { page: 9, pageSize: 20 });

    expect(page).toEqual({ items: [], total: 5, page: 9, pageSize: 20 });
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
    expect(h.db.platformInvoice.findMany).not.toHaveBeenCalled();
  });

  it('shows nothing owed and not invoiced for an agency without a subscription', async () => {
    const h = build();
    h.db.agency.findMany.mockResolvedValue([agencyRow(AGENCY, null)]);
    h.db.agency.count.mockResolvedValue(1);

    const page = await h.service.agencies(operator, query);

    expect(page.items[0]).toMatchObject({
      planName: null,
      subscriptionStatus: null,
      pricePaise: null,
      currentPeriodEnd: null,
      currentPeriodInvoiced: false,
      outstandingPaise: 0,
    });
    expect(h.db.platformInvoice.findMany).not.toHaveBeenCalled();
  });

  it('marks an agency invoiced only when a live invoice matches its current period', async () => {
    const h = build();
    h.db.agency.findMany.mockResolvedValue([
      agencyRow(AGENCY, subscription),
      agencyRow(OTHER_AGENCY, subscription),
    ]);
    h.db.agency.count.mockResolvedValue(2);
    h.db.$queryRaw.mockResolvedValue([
      { agencyId: AGENCY, outstanding: 68000n },
    ]);
    h.db.platformInvoice.findMany.mockResolvedValue([{ agencyId: AGENCY }]);

    const page = await h.service.agencies(operator, query);

    expect(page.items.map((i) => i.currentPeriodInvoiced)).toEqual([
      true,
      false,
    ]);
    expect(page.items.map((i) => i.outstandingPaise)).toEqual([68000, 0]);
    expect(page.items[0]).toMatchObject({
      planName: 'Growth',
      subscriptionStatus: 'ACTIVE',
      pricePaise: 100000,
      currentPeriodEnd: '2026-12-01T00:00:00.000Z',
    });
    expect(h.db.platformInvoice.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        status: 'ISSUED',
        OR: [
          {
            agencyId: AGENCY,
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
          },
          {
            agencyId: OTHER_AGENCY,
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
          },
        ],
      },
    });
    const sums = valuesOf(h.db.$queryRaw)[0] as { values: unknown[] };
    expect(sums.values).toEqual([AGENCY, OTHER_AGENCY]);
    expect(sqlOf(h.db.$queryRaw)).toContain(`i."status" = 'ISSUED'`);
  });
});

describe('PlatformBillingService.voidInvoice', () => {
  /** The invoice row the lock reads. */
  const locked = (status: PlatformInvoiceStatus = 'ISSUED') => ({
    agencyId: AGENCY,
    status,
    totalPaise: 118000,
  });

  it.each(outsiders)('is 403 for %s before any query', async (_n, caller) => {
    const h = build();

    await expect(
      h.service.voidInvoice(caller, INVOICE, 'Wrong GSTIN', NOW),
    ).rejects.toThrow(ForbiddenException);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown invoice and writes nothing', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(null);

    await expect(
      h.service.voidInvoice(operator, INVOICE, 'Wrong GSTIN', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(h.db.platformInvoice.update).not.toHaveBeenCalled();
    expect(h.db.platformTransaction.create).not.toHaveBeenCalled();
  });

  it('is 409 when the invoice is already void', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(locked('VOID'));

    const error = await h.service
      .voidInvoice(operator, INVOICE, 'Wrong GSTIN', NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'This invoice is already void.',
    );
    expect(h.db.platformInvoice.update).not.toHaveBeenCalled();
    expect(h.db.platformTransaction.create).not.toHaveBeenCalled();
  });

  it('is 409 while a live payment is on the invoice', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(locked());
    h.db.platformPayment.count.mockResolvedValue(1);

    const error = await h.service
      .voidInvoice(operator, INVOICE, 'Wrong GSTIN', NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'Reverse the payments on this invoice before voiding it.',
    );
    expect(h.db.platformPayment.count).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE, reversedAt: null },
    });
    expect(h.db.platformInvoice.update).not.toHaveBeenCalled();
  });

  it('locks the row, voids it with who, when and why, and writes a transaction row', async () => {
    const h = build();
    h.db.platformInvoice.findFirst
      .mockResolvedValueOnce(locked())
      .mockResolvedValueOnce(invoiceRow({ status: 'VOID' }));
    h.db.platformPayment.count.mockResolvedValue(0);

    const out = await h.service.voidInvoice(
      operator,
      INVOICE,
      'Wrong GSTIN',
      NOW,
    );

    expect(sqlOf(h.db.$queryRaw)).toContain('"platform_invoices"');
    expect(sqlOf(h.db.$queryRaw)).toContain('FOR UPDATE');
    expect(valuesOf(h.db.$queryRaw)).toEqual([INVOICE]);
    expect(h.db.platformInvoice.update).toHaveBeenCalledWith({
      where: { id: INVOICE },
      data: {
        status: 'VOID',
        voidedAt: NOW,
        voidedById: ME,
        voidReason: 'Wrong GSTIN',
      },
    });
    expect(h.db.platformTransaction.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        kind: 'INVOICE_VOIDED',
        invoiceId: INVOICE,
        amountPaise: 118000,
        note: 'Wrong GSTIN',
        actorId: ME,
      },
    });
    expect(out.status).toBe('VOID');
    expect(h.db.platformInvoice.findFirst.mock.calls[1]?.[0]).toMatchObject({
      where: { AND: [{ id: INVOICE }, {}] },
    });
  });
});

describe('PlatformBillingService.recordPayment', () => {
  const dto = {
    amountPaise: 50000,
    receivedOn: '2026-11-10',
    method: 'BANK_TRANSFER' as const,
  };
  const locked = (status: PlatformInvoiceStatus = 'ISSUED') => ({
    agencyId: AGENCY,
    status,
    totalPaise: 118000,
  });
  function ready(h: ReturnType<typeof build>, paid: number | null = 0) {
    h.db.platformInvoice.findFirst.mockResolvedValue(locked());
    h.db.platformPayment.aggregate.mockResolvedValue({
      _sum: { amountPaise: paid },
    });
    h.db.platformPayment.create.mockResolvedValue({ id: PAYMENT });
    h.db.platformPayment.findFirstOrThrow.mockResolvedValue(paymentRow());
  }

  it.each(outsiders)(
    'is 403 for %s before any date or database work',
    async (_n, caller) => {
      const h = build();

      await expect(
        h.service.recordPayment(caller, INVOICE, dto, NOW),
      ).rejects.toThrow(ForbiddenException);
      expect(h.db.$transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects a date after the India day, without taking the lock', async () => {
    const h = build();
    // 00:30 on 1 Dec in India, still 30 Nov in UTC.
    const now = new Date('2026-11-30T19:00:00.000Z');

    const error = await h.service
      .recordPayment(
        operator,
        INVOICE,
        { ...dto, receivedOn: '2026-12-02' },
        now,
      )
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'The date received cannot be in the future.',
    );
    expect(h.db.$transaction).not.toHaveBeenCalled();
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
  });

  it('accepts the India day itself, even when UTC is still the day before', async () => {
    const h = build();
    ready(h);
    const now = new Date('2026-11-30T19:00:00.000Z');

    await h.service.recordPayment(
      operator,
      INVOICE,
      { ...dto, receivedOn: '2026-12-01' },
      now,
    );

    expect(h.db.platformPayment.create.mock.calls[0]?.[0]).toMatchObject({
      data: { receivedOn: toDbDate('2026-12-01') },
    });
  });

  it('is 404 for an unknown invoice', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(null);

    await expect(
      h.service.recordPayment(operator, INVOICE, dto, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(h.db.platformPayment.create).not.toHaveBeenCalled();
  });

  it('is 409 on a void invoice', async () => {
    const h = build();
    h.db.platformInvoice.findFirst.mockResolvedValue(locked('VOID'));

    const error = await h.service
      .recordPayment(operator, INVOICE, dto, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe('This invoice is void.');
    expect(h.db.platformPayment.create).not.toHaveBeenCalled();
  });

  it('is 400 when the invoice is paid in full', async () => {
    const h = build();
    ready(h, 118000);

    const error = await h.service
      .recordPayment(operator, INVOICE, dto, NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'This invoice is paid in full.',
    );
    expect(h.db.platformPayment.create).not.toHaveBeenCalled();
  });

  it('is 400 with the rupee figure left when the amount is more than owed, and takes the exact balance', async () => {
    const h = build();
    ready(h, 100000);

    const error = await h.service
      .recordPayment(operator, INVOICE, { ...dto, amountPaise: 18001 }, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'This invoice has only ₹180 left to pay.',
    );
    expect(h.db.platformPayment.create).not.toHaveBeenCalled();

    await h.service.recordPayment(
      operator,
      INVOICE,
      { ...dto, amountPaise: 18000 },
      NOW,
    );
    expect(h.db.platformPayment.create).toHaveBeenCalledTimes(1);
  });

  it('counts only live payments, and treats no payments as zero paid', async () => {
    const h = build();
    ready(h, null);

    await h.service.recordPayment(
      operator,
      INVOICE,
      { ...dto, amountPaise: 118000 },
      NOW,
    );

    expect(h.db.platformPayment.aggregate).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE, reversedAt: null },
      _sum: { amountPaise: true },
    });
    expect(h.db.platformPayment.create).toHaveBeenCalledTimes(1);
  });

  it('writes the payment with null reference and notes when left out, and a PAYMENT_RECORDED row', async () => {
    const h = build();
    ready(h);

    const out = await h.service.recordPayment(operator, INVOICE, dto, NOW);

    expect(h.db.platformPayment.create.mock.calls[0]?.[0]).toEqual({
      data: {
        invoiceId: INVOICE,
        agencyId: AGENCY,
        amountPaise: 50000,
        receivedOn: toDbDate('2026-11-10'),
        method: 'BANK_TRANSFER',
        reference: null,
        notes: null,
        recordedById: ME,
      },
      select: { id: true },
    });
    expect(h.db.platformTransaction.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        kind: 'PAYMENT_RECORDED',
        invoiceId: INVOICE,
        paymentId: PAYMENT,
        amountPaise: 50000,
        actorId: ME,
      },
    });
    expect(out).toMatchObject({ id: PAYMENT, amountPaise: 50000 });
  });

  it('keeps a given reference and notes', async () => {
    const h = build();
    ready(h);

    await h.service.recordPayment(
      operator,
      INVOICE,
      { ...dto, reference: 'UTR1', notes: 'Part payment' },
      NOW,
    );

    expect(h.db.platformPayment.create.mock.calls[0]?.[0]).toMatchObject({
      data: { reference: 'UTR1', notes: 'Part payment' },
    });
  });
});

describe('PlatformBillingService.reversePayment', () => {
  function ready(h: ReturnType<typeof build>, reversedAt: Date | null = null) {
    h.db.platformPayment.findFirst.mockResolvedValue({ invoiceId: INVOICE });
    h.db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 118000,
    });
    h.db.platformPayment.findFirstOrThrow
      .mockResolvedValueOnce({
        agencyId: AGENCY,
        amountPaise: 50000,
        reversedAt,
      })
      .mockResolvedValueOnce(paymentRow({ reversedAt: NOW }));
  }

  it.each(outsiders)('is 403 for %s before any query', async (_n, caller) => {
    const h = build();

    await expect(
      h.service.reversePayment(caller, PAYMENT, 'Bounced cheque', NOW),
    ).rejects.toThrow(ForbiddenException);
    expect(h.db.platformPayment.findFirst).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown payment, before the transaction', async () => {
    const h = build();
    h.db.platformPayment.findFirst.mockResolvedValue(null);

    const error = await h.service
      .reversePayment(operator, PAYMENT, 'Bounced cheque', NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(
      'This payment was not found.',
    );
    expect(h.db.platformPayment.findFirst).toHaveBeenCalledWith({
      where: { id: PAYMENT },
      select: { invoiceId: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is 409 when the payment is already reversed', async () => {
    const h = build();
    ready(h, new Date('2026-11-12T05:00:00.000Z'));

    const error = await h.service
      .reversePayment(operator, PAYMENT, 'Bounced cheque', NOW)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(
      'This payment is already reversed.',
    );
    expect(h.db.platformPayment.update).not.toHaveBeenCalled();
    expect(h.db.platformTransaction.create).not.toHaveBeenCalled();
  });

  it('propagates a payment deleted between the two reads and writes nothing', async () => {
    const h = build();
    h.db.platformPayment.findFirst.mockResolvedValue({ invoiceId: INVOICE });
    h.db.platformInvoice.findFirst.mockResolvedValue({
      agencyId: AGENCY,
      status: 'ISSUED',
      totalPaise: 118000,
    });
    const gone = new Error('No record found');
    h.db.platformPayment.findFirstOrThrow.mockRejectedValue(gone);

    await expect(
      h.service.reversePayment(operator, PAYMENT, 'Bounced cheque', NOW),
    ).rejects.toBe(gone);
    expect(h.db.platformPayment.update).not.toHaveBeenCalled();
  });

  it('locks the invoice, marks the payment reversed and writes a PAYMENT_REVERSED row with the original amount', async () => {
    const h = build();
    ready(h);

    const out = await h.service.reversePayment(
      operator,
      PAYMENT,
      'Bounced cheque',
      NOW,
    );

    expect(valuesOf(h.db.$queryRaw)).toEqual([INVOICE]);
    expect(h.db.platformPayment.update).toHaveBeenCalledWith({
      where: { id: PAYMENT },
      data: {
        reversedAt: NOW,
        reversedById: ME,
        reversalReason: 'Bounced cheque',
      },
    });
    expect(h.db.platformTransaction.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        kind: 'PAYMENT_REVERSED',
        invoiceId: INVOICE,
        paymentId: PAYMENT,
        amountPaise: 50000,
        note: 'Bounced cheque',
        actorId: ME,
      },
    });
    expect(out.reversedAt).toBe(NOW.toISOString());
  });
});

describe('PlatformBillingService billing details', () => {
  it('shows the billing name, or the agency name, and the place of supply of a GSTIN', async () => {
    const h = build();
    h.db.agency.findFirstOrThrow
      .mockResolvedValueOnce({
        name: 'Deepa Staffing',
        billingName: null,
        billingGstin: null,
        billingAddress: null,
      })
      .mockResolvedValueOnce({
        name: 'Deepa Staffing',
        billingName: 'Deepa Legal',
        billingGstin: '29AABCU9603R1ZX',
        billingAddress: '1 Road',
      });

    expect(await h.service.details(AGENCY)).toEqual({
      name: 'Deepa Staffing',
      gstin: null,
      address: null,
      placeOfSupply: null,
    });
    expect(await h.service.details(AGENCY)).toEqual({
      name: 'Deepa Legal',
      gstin: '29AABCU9603R1ZX',
      address: '1 Road',
      placeOfSupply: 'Karnataka (29)',
    });
    expect(h.db.agency.findFirstOrThrow.mock.calls[0]?.[0]).toMatchObject({
      where: { id: AGENCY },
    });
  });

  describe('updateDetails', () => {
    const before = {
      billingName: 'A',
      billingGstin: '27AABCU9603R1ZX',
      billingAddress: 'X',
    };
    function ready(h: ReturnType<typeof build>) {
      h.db.agency.findFirstOrThrow
        .mockResolvedValueOnce(before)
        .mockResolvedValue({
          name: 'Deepa Staffing',
          billingName: 'A',
          billingGstin: null,
          billingAddress: 'X',
        });
    }

    it('is 400 for a GSTIN without a state code, before any write', async () => {
      const h = build();

      const error = await h.service
        .updateDetails(AGENCY, ME, { gstin: '00ABCDE1234F1Z5' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toContain(
        'The GSTIN starts with 00, which is not a GST state code.',
      );
      expect(h.db.$transaction).not.toHaveBeenCalled();
    });

    it('clears the GSTIN with null without validating it, and logs only the gstin field', async () => {
      const h = build();
      ready(h);

      await h.service.updateDetails(AGENCY, ME, { gstin: null });

      expect(h.db.agency.update).toHaveBeenCalledWith({
        where: { id: AGENCY },
        data: {
          billingName: undefined,
          billingGstin: null,
          billingAddress: undefined,
        },
      });
      expect(h.db.agencyBillingChange.create).toHaveBeenCalledWith({
        data: { agencyId: AGENCY, changedById: ME, fields: 'gstin' },
      });
    });

    it('logs the names of the changed fields only, never the values', async () => {
      const h = build();
      ready(h);

      await h.service.updateDetails(AGENCY, ME, {
        name: 'A',
        gstin: '29AABCU9603R1ZX',
        address: 'Y',
      });

      const data = argOf<{
        data: { fields: string };
      }>(h.db.agencyBillingChange.create).data;
      expect(data.fields).toBe('gstin, address');
      expect(JSON.stringify(data)).not.toContain('29AABCU9603R1ZX');
      expect(JSON.stringify(data)).not.toContain('Y');
    });

    it('ignores fields that are left out, and writes no change row when nothing differs', async () => {
      const h = build();
      ready(h);

      await h.service.updateDetails(AGENCY, ME, {
        name: 'A',
        gstin: '27AABCU9603R1ZX',
        address: 'X',
      });
      expect(h.db.agency.update).toHaveBeenCalledTimes(1);
      expect(h.db.agencyBillingChange.create).not.toHaveBeenCalled();

      const empty = build();
      ready(empty);
      await empty.service.updateDetails(AGENCY, ME, {});
      expect(empty.db.agencyBillingChange.create).not.toHaveBeenCalled();
    });

    it('logs a name cleared to null', async () => {
      const h = build();
      ready(h);

      await h.service.updateDetails(AGENCY, ME, { name: null });

      expect(h.db.agencyBillingChange.create).toHaveBeenCalledWith({
        data: { agencyId: AGENCY, changedById: ME, fields: 'name' },
      });
    });
  });
});

describe('PlatformBillingService seller profile', () => {
  const dto = {
    legalName: 'First Attempt',
    gstin: '27AAPFU0939F1ZV',
    address: '12 Test Road, Pune',
  };

  it.each(outsiders)('sellerProfile is 403 for %s', async (_n, caller) => {
    const h = build();

    await expect(h.service.sellerProfile(caller)).rejects.toThrow(
      ForbiddenException,
    );
    expect(h.db.platformSellerProfile.findUnique).not.toHaveBeenCalled();
  });

  it('is all null when no profile row exists', async () => {
    const h = build();
    h.db.platformSellerProfile.findUnique.mockResolvedValue(null);

    expect(await h.service.sellerProfile(operator)).toEqual({
      legalName: null,
      gstin: null,
      address: null,
      sacCode: null,
      placeOfSupply: null,
    });
    expect(
      h.db.platformSellerProfile.findUnique.mock.calls[0]?.[0],
    ).toMatchObject({ where: { agencyId: PLATFORM_AGENCY_ID } });
  });

  it('shows the profile with the place of supply of its GSTIN', async () => {
    const h = build();
    h.db.platformSellerProfile.findUnique.mockResolvedValue({
      ...dto,
      sacCode: '998431',
    });

    expect(await h.service.sellerProfile(operator)).toEqual({
      ...dto,
      sacCode: '998431',
      placeOfSupply: 'Maharashtra (27)',
    });
  });

  it('updateSellerProfile is 403 before it validates, so a bad GSTIN does not leak a 400', async () => {
    const h = build();

    await expect(
      h.service.updateSellerProfile(clientOwner, {
        ...dto,
        gstin: '00AAAAA0000A1Z5',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(h.db.platformSellerProfile.upsert).not.toHaveBeenCalled();
  });

  it('rejects an unknown state code and does not write', async () => {
    const h = build();

    const error = await h.service
      .updateSellerProfile(operator, { ...dto, gstin: '00AAAAA0000A1Z5' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toContain(
      'The GSTIN starts with 00',
    );
    expect(h.db.platformSellerProfile.upsert).not.toHaveBeenCalled();
  });

  it('upserts on the platform agency with a null SAC when it is left out', async () => {
    const h = build();
    h.db.platformSellerProfile.findUnique.mockResolvedValue({
      ...dto,
      sacCode: null,
    });

    const out = await h.service.updateSellerProfile(operator, dto);

    const data = {
      legalName: 'First Attempt',
      gstin: '27AAPFU0939F1ZV',
      address: '12 Test Road, Pune',
      sacCode: null,
      updatedById: ME,
    };
    expect(h.db.platformSellerProfile.upsert).toHaveBeenCalledWith({
      where: { agencyId: PLATFORM_AGENCY_ID },
      create: { agencyId: PLATFORM_AGENCY_ID, ...data },
      update: data,
    });
    expect(out.legalName).toBe('First Attempt');
  });

  it('stores a given SAC code', async () => {
    const h = build();
    h.db.platformSellerProfile.findUnique.mockResolvedValue({
      ...dto,
      sacCode: '998431',
    });

    await h.service.updateSellerProfile(operator, {
      ...dto,
      sacCode: '998431',
    });

    expect(h.db.platformSellerProfile.upsert.mock.calls[0]?.[0]).toMatchObject({
      update: { sacCode: '998431' },
    });
  });
});
