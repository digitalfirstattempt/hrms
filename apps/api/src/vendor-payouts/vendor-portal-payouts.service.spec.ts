import { NotFoundException } from '@nestjs/common';
import { VENDOR_LIABILITY_REASON_LABEL } from '@fa/shared';
import { vendorPayoutPortalScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorAgreementFileService } from '../vendors/vendor-agreement-file.service.js';
import type { PayoutForEarnings } from './payout-earnings.js';
import {
  joiningStatusOf,
  payoutBucket,
  VendorPortalPayoutsService,
} from './vendor-portal-payouts.service.js';

vi.mock('./payout-totals.js', () => ({
  payoutTotals: vi.fn().mockResolvedValue({}),
}));

const NOW = new Date('2026-12-06T06:00:00Z');

const row = (over: {
  status: string;
  heldAt: Date | null;
  droppedOn?: Date | null;
  replacementCases?: { id: string }[];
}) => ({
  id: 'p-1',
  code: 'VP-0001',
  joining: {
    joiningDate: new Date('2026-11-03T00:00:00.000Z'),
    droppedOn: over.droppedOn ?? null,
    replacementCases: over.replacementCases ?? [],
    submission: { candidate: { name: 'Deepa' } },
  },
  kind: 'FLAT',
  basisPoints: null,
  flatPaise: 100_000,
  amountPaise: 100_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: new Date('2026-12-03T00:00:00.000Z'),
  paidOn: null,
  method: null,
  reference: null,
  tdsPaise: null,
  vendorInvoiceNo: null,
  agreement: null,
  liabilities: [],
  status: over.status,
  heldAt: over.heldAt,
});

function listOf(rows: object[]) {
  const tx = {
    vendorPayout: {
      // The page, then its earnings rows for `bucket` (none here: the bucket specs below give them).
      findMany: vi.fn().mockResolvedValueOnce(rows).mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(rows.length),
    },
  };
  const prisma = {
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  } as unknown as PrismaService;
  const svc = new VendorPortalPayoutsService(
    prisma,
    {} as unknown as VendorAgreementFileService,
  );
  return svc.list({ id: 'v-1' }, { page: 1, pageSize: 20 });
}

describe('VendorPortalPayoutsService on hold', () => {
  it('tells the vendor a held payout is on hold, with no reason or person', async () => {
    const page = await listOf([
      row({ status: 'DUE', heldAt: new Date('2026-11-10T00:00:00.000Z') }),
    ]);
    expect(page.items[0].onHold).toBe(true);
    expect(page.items[0]).not.toHaveProperty('heldAt');
    expect(page.items[0]).not.toHaveProperty('holdReason');
  });

  it('shows a payout with no hold as not on hold, and a cancelled one never as held', async () => {
    const page = await listOf([
      row({ status: 'DUE', heldAt: null }),
      row({ status: 'CANCELLED', heldAt: new Date() }),
    ]);
    expect(page.items.map((i) => i.onHold)).toEqual([false, false]);
  });
});

describe('VendorPortalPayoutsService joining status (T-2334, FLOW-049)', () => {
  it('shows Active, Dropped or Replaced, and no case or client detail', async () => {
    const page = await listOf([
      row({ status: 'DUE', heldAt: null }),
      row({ status: 'DUE', heldAt: null, droppedOn: new Date('2026-12-01') }),
      row({
        status: 'DUE',
        heldAt: null,
        droppedOn: new Date('2026-12-01'),
        replacementCases: [{ id: 'rc-1' }],
      }),
    ]);
    expect(page.items.map((i) => i.joiningStatus)).toEqual([
      'ACTIVE',
      'DROPPED',
      'REPLACED',
    ]);
    expect(page.items[2]).not.toHaveProperty('replacementCases');
    expect(page.items[2]).not.toHaveProperty('droppedOn');
  });
});

const PAYOUT_ID = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';

function svcWith(prisma: object, files: object = {}) {
  return new VendorPortalPayoutsService(
    prisma as unknown as PrismaService,
    files as unknown as VendorAgreementFileService,
  );
}

describe('VendorPortalPayoutsService.agreementPdf', () => {
  it('is a 404 when the payout is not the vendor own, asking under the portal scope', async () => {
    const prisma = {
      vendorPayout: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const files = { open: vi.fn() };
    await expect(
      svcWith(prisma, files).agreementPdf({ id: 'v-1' }, PAYOUT_ID),
    ).rejects.toThrow(new NotFoundException('This payout was not found.'));
    expect(prisma.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: PAYOUT_ID }, vendorPayoutPortalScope('v-1')],
    });
    expect(vendorPayoutPortalScope('v-1')).toEqual({ vendorId: 'v-1' });
    expect(files.open).not.toHaveBeenCalled();
  });

  it('is a 404 when the payout has no agreement version', async () => {
    const prisma = {
      vendorPayout: {
        findFirst: vi.fn().mockResolvedValue({ agreement: null }),
      },
    };
    const files = { open: vi.fn() };
    await expect(
      svcWith(prisma, files).agreementPdf({ id: 'v-1' }, PAYOUT_ID),
    ).rejects.toThrow(
      new NotFoundException('This payout has no agreement version.'),
    );
    expect(files.open).not.toHaveBeenCalled();
  });

  it('hands the agreement key, name and type to the file service and returns its answer', async () => {
    const agreement = {
      pdfKey: 'k',
      pdfFileName: 'a.pdf',
      pdfMimeType: 'application/pdf',
    };
    const prisma = {
      vendorPayout: { findFirst: vi.fn().mockResolvedValue({ agreement }) },
    };
    const opened = { stream: 'x' };
    const files = { open: vi.fn().mockResolvedValue(opened) };
    await expect(
      svcWith(prisma, files).agreementPdf({ id: 'v-1' }, PAYOUT_ID),
    ).resolves.toBe(opened);
    expect(files.open).toHaveBeenCalledWith(agreement);
  });
});

describe('VendorPortalPayoutsService.earnings', () => {
  /** An unpaid, unheld payout of ₹1,000 with no client invoice that does not wait for the client, due 1 Nov 2026. */
  const earningRow = (id: string) => ({
    id,
    status: 'DUE',
    heldAt: null,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: new Date('2026-11-01T00:00:00.000Z'),
    seatEligibleOn: null,
    needsClientPaid: false,
    liabilities: [],
    joining: { invoiceLines: [], submission: { invoiceLines: [] } },
  });

  it('is all zeros for a vendor with no live payouts, with asOf the India day', async () => {
    const prisma = {
      vendorPayout: { findMany: vi.fn().mockResolvedValue([]) },
    };
    // 20:00 UTC on 6 Dec is 01:30 on 7 Dec in India.
    const res = await svcWith(prisma).earnings(
      { id: 'v-1' },
      new Date('2026-12-06T20:00:00Z'),
    );
    expect(res).toEqual({
      expectedPaise: 0,
      receivedPaise: 0,
      duePaise: 0,
      overduePaise: 0,
      heldPaise: 0,
      adjustedPaise: 0,
      asOf: '2026-12-07',
    });
    expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
  });

  it('reads every live payout in id batches of 500 and sums across the batches', async () => {
    const first = Array.from({ length: 500 }, (_, i) =>
      earningRow(`p-${String(i).padStart(3, '0')}`),
    );
    const second = [earningRow('p-500'), earningRow('p-501')];
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const res = await svcWith({ vendorPayout: { findMany } }).earnings(
      { id: 'v-1' },
      NOW,
    );
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0][0]).not.toHaveProperty('cursor');
    expect(findMany.mock.calls[0][0].take).toBe(500);
    expect(findMany.mock.calls[1][0].cursor).toEqual({ id: 'p-499' });
    expect(findMany.mock.calls[1][0].skip).toBe(1);
    expect(res.overduePaise).toBe(502 * 100_000);
  });

  it('stops after one short batch and asks for the vendor own, not cancelled payouts in id order', async () => {
    const findMany = vi.fn().mockResolvedValue([earningRow('p-1')]);
    await svcWith({ vendorPayout: { findMany } }).earnings({ id: 'v-1' }, NOW);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({
      AND: [vendorPayoutPortalScope('v-1'), { status: { not: 'CANCELLED' } }],
    });
    expect(findMany.mock.calls[0][0].orderBy).toEqual({ id: 'asc' });
  });
});

describe('VendorPortalPayoutsService.list (query and response)', () => {
  const tx = (rows: object[]) => ({
    vendorPayout: {
      // The page, then its earnings rows for `bucket` (none here: the bucket specs below give them).
      findMany: vi.fn().mockResolvedValueOnce(rows).mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(41),
    },
  });
  const prismaOf = (t: object) => ({
    $transaction: (fn: (x: unknown) => unknown) => fn(t),
  });

  it('reads the vendor own payouts, latest due day first, paged, with the page echoed', async () => {
    const t = tx([row({ status: 'DUE', heldAt: null })]);
    const page = await svcWith(prismaOf(t)).list(
      { id: 'v-1' },
      { page: 2, pageSize: 20 },
    );
    const call = t.vendorPayout.findMany.mock.calls[0][0];
    expect(call.where).toEqual({ vendorId: 'v-1' });
    expect(call.orderBy).toEqual([{ dueOn: 'desc' }, { id: 'asc' }]);
    expect(call.skip).toBe(20);
    expect(call.take).toBe(20);
    expect(t.vendorPayout.count).toHaveBeenCalledWith({
      where: { vendorId: 'v-1' },
    });
    expect(page).toMatchObject({
      total: 41,
      page: 2,
      pageSize: 20,
      totals: {},
    });
    expect(page.items).toHaveLength(1);
  });

  it('shows no liability when none is approved and never leaks the liabilities key', async () => {
    const page = await svcWith(
      prismaOf(tx([row({ status: 'DUE', heldAt: null })])),
    ).list({ id: 'v-1' }, { page: 1, pageSize: 20 });
    expect(page.items[0].liability).toBeNull();
    expect(page.items[0]).not.toHaveProperty('liabilities');
    expect(page.items[0]).not.toHaveProperty('heldAt');
  });

  it('maps an approved liability: held back and claw-back default to 0, recovery day is the India day', async () => {
    const base = row({ status: 'PAID', heldAt: null });
    const liability = {
      reason: 'DROPOUT',
      droppedOn: new Date('2026-12-01T00:00:00.000Z'),
      amountPaise: 40_000,
      reducedPaise: null,
      clawbackPaise: null,
      recoveredAt: null as Date | null,
      offsets: [] as { offsetPaise: number }[],
    };
    const t = tx([
      { ...base, liabilities: [liability] },
      {
        ...base,
        liabilities: [
          {
            ...liability,
            reducedPaise: 10_000,
            clawbackPaise: 30_000,
            offsets: [{ offsetPaise: 5_000 }],
            // 20:00 UTC on 3 Dec is 01:30 on 4 Dec in India.
            recoveredAt: new Date('2026-12-03T20:00:00.000Z'),
          },
        ],
      },
      {
        ...base,
        liabilities: [
          {
            ...liability,
            reducedPaise: 10_000,
            clawbackPaise: 30_000,
            offsets: [{ offsetPaise: 5_000 }],
          },
        ],
      },
    ]);
    const { items } = await svcWith(prismaOf(t)).list(
      { id: 'v-1' },
      { page: 1, pageSize: 20 },
    );
    expect(items[0].liability).toEqual({
      reason: 'DROPOUT',
      reasonLabel: VENDOR_LIABILITY_REASON_LABEL.DROPOUT,
      droppedOn: '2026-12-01',
      amountPaise: 40_000,
      heldBackPaise: 0,
      clawbackPaise: 0,
      clawbackOpenPaise: 0,
      recoveredOn: null,
    });
    expect(items[1].liability).toMatchObject({
      heldBackPaise: 10_000,
      clawbackPaise: 30_000,
      clawbackOpenPaise: 0,
      recoveredOn: '2026-12-04',
    });
    expect(items[2].liability).toMatchObject({
      clawbackOpenPaise: 25_000,
      recoveredOn: null,
    });
  });

  it('shows the agreement version and whether a PDF exists, not the key', async () => {
    const base = row({ status: 'DUE', heldAt: null });
    const { items } = await svcWith(
      prismaOf(
        tx([
          base,
          { ...base, agreement: { version: 3, pdfKey: '' } },
          { ...base, agreement: { version: 3, pdfKey: 'k' } },
        ]),
      ),
    ).list({ id: 'v-1' }, { page: 1, pageSize: 20 });
    expect(items.map((i) => [i.agreementVersion, i.hasAgreementPdf])).toEqual([
      [null, false],
      [3, false],
      [3, true],
    ]);
    expect(items[2]).not.toHaveProperty('agreement');
  });

  it('is not on hold when paid, even with a hold date set', async () => {
    const { items } = await svcWith(
      prismaOf(tx([row({ status: 'PAID', heldAt: new Date() })])),
    ).list({ id: 'v-1' }, { page: 1, pageSize: 20 });
    expect(items[0].onHold).toBe(false);
  });

  it('formats the days and names the candidate', async () => {
    const { items } = await svcWith(
      prismaOf(tx([row({ status: 'DUE', heldAt: null })])),
    ).list({ id: 'v-1' }, { page: 1, pageSize: 20 });
    expect(items[0]).toMatchObject({
      candidateName: 'Deepa',
      joiningDate: '2026-11-03',
      dueOn: '2026-12-03',
      paidOn: null,
      replacementEndsOn: null,
    });
  });
});

describe('joiningStatusOf', () => {
  it('lets a replacement win over a drop date, then drop, else active', () => {
    expect(
      joiningStatusOf({ droppedOn: null, replacementCases: [{ id: 'x' }] }),
    ).toBe('REPLACED');
    expect(
      joiningStatusOf({ droppedOn: new Date(), replacementCases: [] }),
    ).toBe('DROPPED');
    expect(joiningStatusOf({ droppedOn: null, replacementCases: [] })).toBe(
      'ACTIVE',
    );
  });
});

describe('payoutBucket (T-2412)', () => {
  const TODAY = '2026-12-13';
  const p = (over: Partial<PayoutForEarnings> = {}): PayoutForEarnings => ({
    status: 'DUE',
    heldAt: null,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 500_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: '2026-12-20',
    seatEligibleOn: null,
    needsClientPaid: false,
    invoice: null,
    ...over,
  });
  const invoice = (receivedOn: string | null) => ({
    totalPaise: 10_000_000,
    offsetPaise: 0,
    receipts: receivedOn ? [{ receivedOn, paise: 10_000_000 }] : [],
  });

  it('is null for a cancelled payout', () => {
    expect(payoutBucket(p({ status: 'CANCELLED' }), TODAY)).toBeNull();
  });

  it('is Received when paid, or when nothing is left owed', () => {
    expect(payoutBucket(p({ status: 'PAID', paidPaise: 500_000 }), TODAY)).toBe(
      'RECEIVED',
    );
    expect(payoutBucket(p({ paidPaise: 500_000 }), TODAY)).toBe('RECEIVED');
  });

  it('is Held while on hold, whatever the day', () => {
    expect(
      payoutBucket(p({ heldAt: new Date(), dueOn: '2026-11-01' }), TODAY),
    ).toBe('HELD');
  });

  it('with no client wait: Due on or before its day, Overdue the day after', () => {
    expect(payoutBucket(p({ dueOn: '2026-12-20' }), TODAY)).toBe('DUE');
    expect(payoutBucket(p({ dueOn: TODAY }), TODAY)).toBe('DUE');
    expect(payoutBucket(p({ dueOn: '2026-12-12' }), TODAY)).toBe('OVERDUE');
  });

  it('waiting on the client: Expected before the client pays, even past its own day', () => {
    expect(
      payoutBucket(p({ needsClientPaid: true, dueOn: '2026-11-01' }), TODAY),
    ).toBe('EXPECTED');
    expect(
      payoutBucket(p({ dueOn: '2026-11-01', invoice: invoice(null) }), TODAY),
    ).toBe('EXPECTED');
  });

  it('after the client pays: Due within 7 days of the receipt, Overdue once they pass', () => {
    expect(
      payoutBucket(
        p({ dueOn: '2026-11-01', invoice: invoice('2026-12-10') }),
        TODAY,
      ),
    ).toBe('DUE');
    expect(
      payoutBucket(
        p({ dueOn: '2026-11-01', invoice: invoice('2026-11-20') }),
        TODAY,
      ),
    ).toBe('OVERDUE');
  });

  it('a part-paid payout still owed counts where the rest stands, not Received', () => {
    expect(
      payoutBucket(p({ paidPaise: 100_000, dueOn: '2026-12-12' }), TODAY),
    ).toBe('OVERDUE');
  });
});

describe('VendorPortalPayoutsService.list bucket (T-2412)', () => {
  const earningsRow = (
    id: string,
    dueOn: string,
    heldAt: Date | null = null,
  ) => ({
    id,
    status: 'DUE',
    heldAt,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: new Date(`${dueOn}T00:00:00.000Z`),
    seatEligibleOn: null,
    needsClientPaid: false,
    liabilities: [],
    joining: { invoiceLines: [], submission: { invoiceLines: [] } },
  });

  function run(pageRows: object[], earningRows: object[]) {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(pageRows)
      .mockResolvedValueOnce(earningRows);
    const tx = {
      vendorPayout: {
        findMany,
        count: vi.fn().mockResolvedValue(pageRows.length),
      },
    };
    const svc = new VendorPortalPayoutsService(
      {
        $transaction: (fn: (t: unknown) => unknown) => fn(tx),
      } as unknown as PrismaService,
      {} as unknown as VendorAgreementFileService,
    );
    return {
      findMany,
      page: svc.list({ id: 'v-1' }, { page: 1, pageSize: 20 }, NOW),
    };
  }

  it("reads the page's ids under the portal scope with the earnings columns, and sets each row's bucket by the India day", async () => {
    // NOW is 6 Dec 2026 in India: a 3 Dec due day has passed, a 6 Dec one has not.
    const late = { ...row({ status: 'DUE', heldAt: null }), id: 'p-1' };
    const today = { ...row({ status: 'DUE', heldAt: null }), id: 'p-2' };
    const { findMany, page } = run(
      [late, today],
      [earningsRow('p-2', '2026-12-06'), earningsRow('p-1', '2026-12-03')],
    );
    const out = await page;
    expect(findMany.mock.calls[1][0]).toMatchObject({
      where: { AND: [{ vendorId: 'v-1' }, { id: { in: ['p-1', 'p-2'] } }] },
      select: expect.objectContaining({
        needsClientPaid: true,
        seatEligibleOn: true,
      }),
    });
    expect(out.items.map((i) => [i.id, i.bucket])).toEqual([
      ['p-1', 'OVERDUE'],
      ['p-2', 'DUE'],
    ]);
  });

  it('a held row is Held, and a row with no earnings row (cancelled) is null', async () => {
    const held = { ...row({ status: 'DUE', heldAt: new Date() }), id: 'p-1' };
    const cancelled = {
      ...row({ status: 'CANCELLED', heldAt: null }),
      id: 'p-2',
    };
    const out = await run(
      [held, cancelled],
      [earningsRow('p-1', '2026-12-03', new Date())],
    ).page;
    expect(out.items.map((i) => i.bucket)).toEqual(['HELD', null]);
  });

  it('reads no earnings rows for an empty page', async () => {
    const { findMany, page } = run([], []);
    expect((await page).items).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
