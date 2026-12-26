import { describe, expect, it } from 'vitest';
import { emptyBuckets } from '../vendor-payouts/payout-earnings.js';
import {
  addIncentive,
  earningsIncentive,
  incentivesStanding,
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

describe('earningsIncentive (T-2155, T-2333, T-2508)', () => {
  type Row = Parameters<typeof earningsIncentive>[0];
  const invoice = (settledPaise: number) => [
    { invoice: { totalPaise: 100, settledPaise, offsetPaise: 0 } },
  ];
  const row = (over: Partial<Row> = {}): Row => ({
    id: 'i1',
    status: 'PENDING',
    heldAt: null,
    amountPaise: 5_000,
    dueOn: new Date('2026-11-20T00:00:00Z'),
    receiptOn: null,
    joining: {
      invoiceLines: [],
      submission: { invoiceLines: [] },
      replacementCases: [],
    },
    ...over,
  });
  const paid = (over: Partial<Row>) => earningsIncentive(row(over)).clientPaid;

  it('is paid by the client only when the joining or selection invoice is settled', () => {
    expect(earningsIncentive(row())).toEqual({ ...base, clientPaid: false });
    const lines = (own: number | null, selection: number | null) => ({
      joining: {
        invoiceLines: own === null ? [] : invoice(own),
        submission: {
          invoiceLines: selection === null ? [] : invoice(selection),
        },
        replacementCases: [],
      },
    });
    expect(paid(lines(99, null))).toBe(false);
    expect(paid(lines(100, null))).toBe(true);
    expect(paid(lines(null, 100))).toBe(true);
    expect(paid(lines(99, 100))).toBe(false);
  });

  it('is paid by the client once the invoice of the linked replacement is settled (T-2533)', () => {
    const replacedBy = (settled: number) => ({
      joining: {
        invoiceLines: [],
        submission: { invoiceLines: [] },
        replacementCases: [
          {
            replacementJoining: {
              invoiceLines: invoice(settled),
              submission: { invoiceLines: [] },
              replacementCases: [],
            },
          },
        ],
      },
    });
    expect(paid(replacedBy(100))).toBe(true);
    expect(paid(replacedBy(99))).toBe(false);
  });

  it('counts a receipt row as paid, and one with no joining as not waiting', () => {
    expect(paid({ receiptOn: new Date('2026-11-01T00:00:00Z') })).toBe(true);
    expect(paid({ joining: null })).toBeNull();
  });
});

describe('incentivesStanding (T-2508, D-22508c): one line for a joining, by the rule of My incentives', () => {
  const at = (list: Partial<IncentiveForEarnings>[], today = '2026-11-21') =>
    incentivesStanding(
      list.map((i) => ({ ...base, ...i })),
      today,
    );

  it('has no due day while it waits for the client, however old the stored day is', () => {
    expect(at([{ clientPaid: false }])).toEqual({
      amountPaise: 5_000,
      bucket: 'EXPECTED',
      dueOn: null,
    });
  });

  it('is due on its day and overdue the day after, once the client paid', () => {
    expect(at([{}], '2026-11-20')).toEqual({
      amountPaise: 5_000,
      bucket: 'DUE',
      dueOn: '2026-11-20',
    });
    expect(at([{}])).toMatchObject({ bucket: 'OVERDUE', dueOn: '2026-11-20' });
  });

  it('sums several and takes the most pressing, with the earliest due day of those payable', () => {
    expect(
      at([
        { clientPaid: false, dueOn: '2026-10-01' },
        { dueOn: '2026-12-10' },
        { dueOn: '2026-12-01' },
        { status: 'PAID', dueOn: '2026-09-01' },
      ]),
    ).toEqual({ amountPaise: 20_000, bucket: 'DUE', dueOn: '2026-12-01' });
  });

  it('is on hold or received with no day, and null with no incentive', () => {
    expect(at([{ heldAt: new Date() }])).toMatchObject({
      bucket: 'HELD',
      dueOn: null,
    });
    expect(at([{ status: 'PAID' }])).toMatchObject({
      bucket: 'RECEIVED',
      dueOn: null,
    });
    expect(at([])).toEqual({ amountPaise: 0, bucket: null, dueOn: null });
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
