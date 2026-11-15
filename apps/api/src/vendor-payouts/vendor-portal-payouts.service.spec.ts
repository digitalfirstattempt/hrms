import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorAgreementFileService } from '../vendors/vendor-agreement-file.service.js';
import { VendorPortalPayoutsService } from './vendor-portal-payouts.service.js';

vi.mock('./payout-totals.js', () => ({
  payoutTotals: vi.fn().mockResolvedValue({}),
}));

const row = (over: { status: string; heldAt: Date | null }) => ({
  id: 'p-1',
  code: 'VP-0001',
  joining: {
    joiningDate: new Date('2026-11-03T00:00:00.000Z'),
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
  ...over,
});

function listOf(rows: object[]) {
  const tx = {
    vendorPayout: {
      findMany: vi.fn().mockResolvedValue(rows),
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
