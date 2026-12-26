import { ConflictException } from '@nestjs/common';
import { paidInFullData } from './payout-settled.js';

describe('paidInFullData (T-2545)', () => {
  const tx = (last: object | null, tdsPaise: number | null) => ({
    vendorPayoutPayment: {
      findFirst: vi.fn().mockResolvedValue(last),
      aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise } }),
    },
  });

  it('copies the latest payment in force and adds up the TDS of all of them', async () => {
    const last = {
      paidOn: new Date('2026-12-01T00:00:00Z'),
      method: 'UPI',
      reference: 'R-1',
      vendorInvoiceNo: null,
      paidById: 'u-1',
    };
    const db = tx(last, 300);
    await expect(paidInFullData(db as never, 'p-1')).resolves.toEqual({
      status: 'PAID',
      ...last,
      tdsPaise: 300,
    });
    expect(db.vendorPayoutPayment.findFirst.mock.calls[0][0].where).toEqual({
      payoutId: 'p-1',
      reversedAt: null,
    });
    expect(db.vendorPayoutPayment.aggregate.mock.calls[0][0].where).toEqual({
      payoutId: 'p-1',
      reversedAt: null,
    });
  });

  it('is a 409 when no payment is in force', async () => {
    await expect(
      paidInFullData(tx(null, null) as never, 'p-1'),
    ).rejects.toThrow(ConflictException);
  });
});
