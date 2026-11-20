import { describe, expect, it } from 'vitest';
import {
  addPayout,
  emptyBuckets,
  type PayoutForEarnings,
} from './payout-earnings.js';

const base: PayoutForEarnings = {
  status: 'DUE',
  heldAt: null,
  kind: 'FLAT',
  basisPoints: null,
  amountPaise: 100_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  invoice: null,
};

function bucketsOf(payout: PayoutForEarnings, today = '2026-11-20') {
  const b = emptyBuckets();
  addPayout(b, payout, today);
  return b;
}

describe('addPayout (T-2155, FLOW-049, D-22155c)', () => {
  it('a payout with no client invoice is all expected', () => {
    expect(bucketsOf(base)).toEqual({
      ...emptyBuckets(),
      expectedPaise: 100_000,
    });
  });

  it('a half-paid invoice releases half: due within 7 days of the receipt, overdue after', () => {
    const invoice = {
      totalPaise: 200_000,
      offsetPaise: 0,
      receipts: [{ receivedOn: '2026-11-15', paise: 100_000 }],
    };
    expect(bucketsOf({ ...base, invoice }, '2026-11-20')).toEqual({
      ...emptyBuckets(),
      expectedPaise: 50_000,
      duePaise: 50_000,
    });
    expect(bucketsOf({ ...base, invoice }, '2026-11-23')).toEqual({
      ...emptyBuckets(),
      expectedPaise: 50_000,
      overduePaise: 50_000,
    });
  });

  it('a payment is set against the released part first', () => {
    const invoice = {
      totalPaise: 200_000,
      offsetPaise: 0,
      receipts: [
        { receivedOn: '2026-11-01', paise: 100_000 },
        { receivedOn: '2026-11-19', paise: 100_000 },
      ],
    };
    expect(
      bucketsOf({ ...base, paidPaise: 30_000, invoice }, '2026-11-20'),
    ).toEqual({
      ...emptyBuckets(),
      receivedPaise: 30_000,
      overduePaise: 20_000,
      duePaise: 50_000,
    });
  });

  it('a held payout is held, a paid one received, a cancelled one nowhere', () => {
    expect(
      bucketsOf({ ...base, heldAt: new Date(), paidPaise: 10_000 }),
    ).toEqual({
      ...emptyBuckets(),
      receivedPaise: 10_000,
      heldPaise: 90_000,
    });
    expect(bucketsOf({ ...base, status: 'PAID', paidPaise: 100_000 })).toEqual({
      ...emptyBuckets(),
      receivedPaise: 100_000,
    });
    expect(bucketsOf({ ...base, status: 'CANCELLED' })).toEqual(emptyBuckets());
  });

  it('the buckets of an open payout add up to what is owed', () => {
    const b = bucketsOf({
      ...base,
      adjustmentPaise: -10_000,
      paidPaise: 5_000,
      invoice: {
        totalPaise: 300_000,
        offsetPaise: 0,
        receipts: [{ receivedOn: '2026-11-01', paise: 100_000 }],
      },
    });
    expect(
      b.expectedPaise +
        b.receivedPaise +
        b.duePaise +
        b.overduePaise +
        b.heldPaise,
    ).toBe(90_000);
  });
});
