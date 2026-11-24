import { describe, expect, it } from 'vitest';
import { emptyBuckets } from '../vendor-payouts/payout-earnings.js';
import {
  addIncentive,
  invoicePaid,
  receiptsForecastPaise,
  type IncentiveForEarnings,
} from './incentive-earnings.js';
import { receivedFeePaise } from './incentive-amount.js';

const base: IncentiveForEarnings = {
  status: 'PENDING',
  heldAt: null,
  amountPaise: 5_000,
  dueOn: '2026-11-20',
  clientPaid: true,
};

function bucketOf(i: IncentiveForEarnings, today = '2026-11-20') {
  const b = emptyBuckets();
  addIncentive(b, i, today);
  return b;
}

describe('addIncentive (T-2155, FLOW-049, D-22155c)', () => {
  it('puts each incentive in exactly one bucket', () => {
    expect(bucketOf({ ...base, status: 'PAID' }).receivedPaise).toBe(5_000);
    expect(bucketOf({ ...base, heldAt: new Date() }).heldPaise).toBe(5_000);
    expect(bucketOf({ ...base, clientPaid: false }).expectedPaise).toBe(5_000);
    // A raised receipt row (T-2333) is passed clientPaid true even on a part-paid invoice: due or overdue, never expected.
    expect(
      bucketOf({ ...base, clientPaid: true, dueOn: '2026-11-25' }).duePaise,
    ).toBe(5_000);
    expect(bucketOf(base).duePaise).toBe(5_000);
    expect(bucketOf(base, '2026-11-21').overduePaise).toBe(5_000);
    expect(
      bucketOf({ ...base, status: 'APPROVED', clientPaid: null }).duePaise,
    ).toBe(5_000);
    for (const status of ['REJECTED', 'CANCELLED', 'LAPSED']) {
      expect(bucketOf({ ...base, status })).toEqual(emptyBuckets());
    }
  });
});

describe('invoicePaid', () => {
  it('is settled in full with something really owed', () => {
    expect(
      invoicePaid({ totalPaise: 100, settledPaise: 100, offsetPaise: 0 }),
    ).toBe(true);
    expect(
      invoicePaid({ totalPaise: 100, settledPaise: 99, offsetPaise: 0 }),
    ).toBe(false);
    expect(
      invoicePaid({ totalPaise: 100, settledPaise: 100, offsetPaise: 100 }),
    ).toBe(false);
  });
});

describe('receivedFeePaise (T-2155, D-22155b)', () => {
  it('is the line fee times the cash share of the invoice, rounded down', () => {
    // Fee 1,00,000 on an invoice of 1,18,000 (GST): paid in full in cash.
    expect(
      receivedFeePaise(100_000, {
        totalPaise: 118_000,
        settledPaise: 118_000,
        offsetPaise: 0,
      }),
    ).toBe(100_000);
    // 18,000 written off: only 1,00,000 of cash came in.
    expect(
      receivedFeePaise(100_000, {
        totalPaise: 118_000,
        settledPaise: 118_000,
        offsetPaise: 18_000,
      }),
    ).toBe(84_745);
    expect(
      receivedFeePaise(100_000, {
        totalPaise: 118_000,
        settledPaise: 0,
        offsetPaise: 0,
      }),
    ).toBe(0);
  });
});

describe('receiptsForecastPaise (T-2222, D-22222)', () => {
  it("is the rule's share of the line while the invoice is still owed", () => {
    const owed = { totalPaise: 1_180_000, settledPaise: 0, offsetPaise: 0 };
    expect(receiptsForecastPaise(1_000_000, owed, 1_000)).toBe(100_000);
    // Part paid: what the client paid is released per receipt, so only the unpaid half is still expected (T-2333).
    expect(
      receiptsForecastPaise(
        1_000_000,
        { ...owed, settledPaise: 590_000 },
        1_000,
      ),
    ).toBe(50_000);
  });

  it('is 0 once the invoice is paid or cleared by credits, or with no fee', () => {
    const paid = { totalPaise: 100, settledPaise: 100, offsetPaise: 0 };
    expect(receiptsForecastPaise(1_000_000, paid, 1_000)).toBe(0);
    expect(
      receiptsForecastPaise(
        1_000_000,
        { totalPaise: 100, settledPaise: 50, offsetPaise: 100 },
        1_000,
      ),
    ).toBe(0);
    expect(
      receiptsForecastPaise(
        0,
        { totalPaise: 100, settledPaise: 0, offsetPaise: 0 },
        1_000,
      ),
    ).toBe(0);
  });
});
