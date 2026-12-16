import { describe, expect, it } from 'vitest';
import {
  releasablePaise,
  receiptDueOn,
  releaseSchedule,
} from './payout-release.js';

const inv = (settledPaise: number, offsetPaise = 0, totalPaise = 100000) => ({
  totalPaise,
  settledPaise,
  offsetPaise,
});

describe('releasablePaise', () => {
  it('releases nothing before any receipt', () => {
    expect(releasablePaise(50000, inv(0))).toBe(0);
  });
  it('releases the collected share, rounded down', () => {
    expect(releasablePaise(50000, inv(25000))).toBe(12500);
    expect(releasablePaise(10001, inv(33333))).toBe(3333);
  });
  it('releases all once collected in full', () => {
    expect(releasablePaise(50000, inv(100000))).toBe(50000);
  });
  it('takes credit notes out of both sides', () => {
    // 20,000 credited; 40,000 cash of the 80,000 still owed is half.
    expect(releasablePaise(50000, inv(60000, 20000))).toBe(25000);
  });
  it('releases nothing when nothing is owed or the invoice is fully credited', () => {
    expect(releasablePaise(0, inv(50000))).toBe(0);
    expect(releasablePaise(50000, inv(100000, 100000))).toBe(0);
  });
});

describe('releasablePaise for a percent payout (T-1756, D-1756)', () => {
  const pct = { kind: 'PERCENT_OF_CTC' as const, basisPoints: 1000 };
  // A placement fee of 1,00,000 rupees at 18 percent GST: invoice 1,18,000 rupees (paise below).
  const FEE = 10_000_000;
  const GST = 1_800_000;
  it('releases half the payout once half the fee is paid, not the percent of the cash', () => {
    // CTC 6,00,000 rupees at 10 percent owes 60,000 rupees; half the invoice (GST included) is received.
    const invoice = inv((FEE + GST) / 2, 0, FEE + GST);
    expect(releasablePaise(6_000_000, invoice, pct)).toBe(3_000_000);
  });
  it('leaves GST out: the share of the fee paid is the share of the invoice paid', () => {
    // 59,000 of 1,18,000 rupees received pays 50,000 of the 1,00,000 rupee fee: half, not 59 percent.
    const invoice = inv(5_900_000, 0, FEE + GST);
    expect(releasablePaise(6_000_000, invoice, pct)).toBe(3_000_000);
    expect(releasablePaise(6_000_000, invoice, pct)).not.toBe(590_000);
  });
  it('splits a receipt over two placements on one invoice by their fees', () => {
    // Fees 1,00,000 and 3,00,000 rupees plus 18 percent GST; a quarter of the invoice received pays a quarter of each fee.
    const total = 47_200_000;
    const invoice = inv(total / 4, 0, total);
    expect(releasablePaise(6_000_000, invoice, pct)).toBe(1_500_000);
    expect(
      releasablePaise(9_000_000, invoice, {
        kind: 'PERCENT_OF_CTC',
        basisPoints: 500,
      }),
    ).toBe(2_250_000);
  });
  it('never releases more than the payout when the client overpays', () => {
    expect(releasablePaise(6_000_000, inv(130_000, 0, 118_000), pct)).toBe(
      6_000_000,
    );
    expect(releasablePaise(8000, inv(100000), pct)).toBe(8000);
  });
  it('releases nothing before a receipt or with nothing owed', () => {
    expect(releasablePaise(8000, inv(0), pct)).toBe(0);
    expect(releasablePaise(0, inv(50000), pct)).toBe(0);
  });
  it('rounds down to the paisa, never up', () => {
    // 10,001 x 33,333 / 1,00,000 = 3,333.66 paise.
    expect(releasablePaise(10001, inv(33333), pct)).toBe(3333);
  });
  it('takes credit notes out of both sides, as for a flat payout', () => {
    expect(releasablePaise(8000, inv(60000, 20000), pct)).toBe(4000);
  });
  it('releases a percent and a flat payout of the same owed amount alike', () => {
    const invoice = inv(2_500_000, 0, 5_000_000);
    expect(releasablePaise(6_000_000, invoice, pct)).toBe(
      releasablePaise(6_000_000, invoice),
    );
  });
});

describe('receiptDueOn', () => {
  it('is the receipt date plus 7 days', () => {
    expect(receiptDueOn('2026-11-25')).toBe('2026-12-02');
  });
});

describe('releaseSchedule (T-1711)', () => {
  const invoice = { totalPaise: 100000, offsetPaise: 0 };
  it('gives each receipt day its part and a due day 7 days later', () => {
    expect(
      releaseSchedule(50000, invoice, [
        { receivedOn: '2026-11-10', paise: 25000 },
        { receivedOn: '2026-11-20', paise: 75000 },
      ]),
    ).toEqual([
      {
        receivedOn: '2026-11-10',
        dueOn: '2026-11-17',
        releasedPaise: 12500,
        cumulativePaise: 12500,
      },
      {
        receivedOn: '2026-11-20',
        dueOn: '2026-11-27',
        releasedPaise: 37500,
        cumulativePaise: 50000,
      },
    ]);
  });
  it('adds up receipts of one day and sorts the days', () => {
    const rows = releaseSchedule(50000, invoice, [
      { receivedOn: '2026-11-20', paise: 50000 },
      { receivedOn: '2026-11-10', paise: 10000 },
      { receivedOn: '2026-11-10', paise: 10000 },
    ]);
    expect(rows.map((r) => [r.receivedOn, r.releasedPaise])).toEqual([
      ['2026-11-10', 10000],
      ['2026-11-20', 25000],
    ]);
  });
  it('the parts add up to releasablePaise on the whole collection', () => {
    const receipts = [
      { receivedOn: '2026-11-01', paise: 33333 },
      { receivedOn: '2026-11-02', paise: 33333 },
      { receivedOn: '2026-11-03', paise: 20000 },
    ];
    const rows = releaseSchedule(10001, invoice, receipts);
    const sum = rows.reduce((s, r) => s + r.releasedPaise, 0);
    expect(sum).toBe(
      releasablePaise(10001, {
        totalPaise: 100000,
        settledPaise: 86666,
        offsetPaise: 0,
      }),
    );
  });
  it('a percent payout releases the share of the fee each receipt pays, cumulative so never twice (T-1756)', () => {
    const rows = releaseSchedule(
      8000,
      invoice,
      [
        { receivedOn: '2026-11-01', paise: 50000 },
        { receivedOn: '2026-11-02', paise: 40000 },
        { receivedOn: '2026-11-03', paise: 30000 },
      ],
      { kind: 'PERCENT_OF_CTC', basisPoints: 1000 },
    );
    // Half, then 90 percent, then all (the overpayment releases nothing more).
    expect(rows.map((r) => r.releasedPaise)).toEqual([4000, 3200, 800]);
    expect(rows.at(-1)?.cumulativePaise).toBe(8000);
  });
  it('is empty with no receipts', () => {
    expect(releaseSchedule(50000, invoice, [])).toEqual([]);
  });
});
