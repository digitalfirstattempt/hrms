import {
  incentiveDueOn,
  percentOfFeePaise,
  receiptsReleaseSchedule,
  slabAmountPaise,
  slabRatePaise,
  slabTopUp,
  unraisedReceiptShares,
  type ReceiptShare,
} from './incentive-amount.js';

describe('percentOfFeePaise', () => {
  it('works out a share of the fee in paise (8.33% of Rs 50,000)', () => {
    // 5,000,000 x 833 / 10,000 = 416,500 paise = Rs 4,165.
    expect(percentOfFeePaise(5_000_000, 833)).toBe(416_500);
  });

  it('rounds half up to the paisa', () => {
    expect(percentOfFeePaise(1, 5000)).toBe(1); // 0.5 up
    expect(percentOfFeePaise(3, 1666)).toBe(0); // 0.4998 down
    expect(percentOfFeePaise(3, 1667)).toBe(1); // 0.5001 up
  });

  it('pays the whole fee at 100% and stays exact at the largest fee', () => {
    expect(percentOfFeePaise(2_147_483_647, 10_000)).toBe(2_147_483_647);
  });
});

describe('slabRatePaise', () => {
  const tiers = [
    { fromJoinings: 3, amountPaise: 100_000 },
    { fromJoinings: 5, amountPaise: 150_000 },
    { fromJoinings: 10, amountPaise: 250_000 },
  ];

  it('pays nothing below the first tier', () => {
    expect(slabRatePaise(tiers, 0)).toBeNull();
    expect(slabRatePaise(tiers, 2)).toBeNull();
  });

  it('uses the highest tier reached, for every joining of the month', () => {
    expect(slabRatePaise(tiers, 3)).toBe(100_000);
    expect(slabRatePaise(tiers, 4)).toBe(100_000);
    expect(slabRatePaise(tiers, 5)).toBe(150_000);
    expect(slabRatePaise(tiers, 9)).toBe(150_000);
    expect(slabRatePaise(tiers, 10)).toBe(250_000);
    expect(slabRatePaise(tiers, 400)).toBe(250_000);
  });

  it('does not depend on the order the tiers are given in', () => {
    expect(slabRatePaise([...tiers].reverse(), 6)).toBe(150_000);
  });
});

describe('slabAmountPaise', () => {
  it('multiplies the rate by the joinings', () => {
    expect(slabAmountPaise(150_000, 5)).toBe(750_000);
  });

  it('refuses a total that does not fit an Int', () => {
    expect(slabAmountPaise(10_000_000, 215)).toBeNull();
    expect(slabAmountPaise(10_000_000, 214)).toBe(2_140_000_000);
  });
});

describe('incentiveDueOn', () => {
  it('is the joining date plus the billing days', () => {
    expect(incentiveDueOn('2026-11-03', 30)).toBe('2026-12-03');
    expect(incentiveDueOn('2026-12-20', 15)).toBe('2027-01-04');
  });

  it('is the joining date when the client has no billing days', () => {
    expect(incentiveDueOn('2026-11-03', null)).toBe('2026-11-03');
    expect(incentiveDueOn('2026-11-03', 0)).toBe('2026-11-03');
  });
});

describe('receiptsReleaseSchedule (T-2333, FLOW-046/047)', () => {
  const invoice = { totalPaise: 1_180_000, offsetPaise: 0 };
  const tenPercent = (fee: number) => percentOfFeePaise(fee, 1000);

  it('releases a part per receipt, summing to the whole, each due receipt + 7', () => {
    const parts = receiptsReleaseSchedule(
      1_000_000,
      invoice,
      [
        { receivedOn: '2026-11-15', paise: 590_000 },
        { receivedOn: '2026-11-10', paise: 590_000 },
      ],
      tenPercent,
    );
    expect(parts.map((p) => p.receivedOn)).toEqual([
      '2026-11-10',
      '2026-11-15',
    ]);
    expect(parts.map((p) => p.dueOn)).toEqual(['2026-11-17', '2026-11-22']);
    expect(parts.map((p) => p.amountPaise)).toEqual([50_000, 50_000]);
    expect(parts.reduce((a, p) => a + p.feePaise, 0)).toBe(1_000_000);
  });

  it('rounds down so the parts never overpay the whole', () => {
    const parts = receiptsReleaseSchedule(
      1_000_001,
      { totalPaise: 3, offsetPaise: 0 },
      [
        { receivedOn: '2026-11-01', paise: 1 },
        { receivedOn: '2026-11-02', paise: 1 },
        { receivedOn: '2026-11-03', paise: 1 },
      ],
      tenPercent,
    );
    expect(parts.reduce((a, p) => a + p.amountPaise, 0)).toBeLessThanOrEqual(
      tenPercent(1_000_001),
    );
    expect(parts.every((p) => p.amountPaise >= 0)).toBe(true);
  });

  it('leaves credit notes and write-offs out and caps over-collection', () => {
    const credited = receiptsReleaseSchedule(
      1_000_000,
      { totalPaise: 1_180_000, offsetPaise: 590_000 },
      [{ receivedOn: '2026-11-10', paise: 590_000 }],
      tenPercent,
    );
    // Only cash counts: a share of the fee relative to the invoice total.
    expect(credited[0]?.amountPaise).toBe(50_000);
    const over = receiptsReleaseSchedule(
      1_000_000,
      invoice,
      [
        { receivedOn: '2026-11-10', paise: 1_180_000 },
        { receivedOn: '2026-11-11', paise: 500_000 },
      ],
      tenPercent,
    );
    expect(over.map((p) => p.amountPaise)).toEqual([100_000, 0]);
  });
});

describe('unraisedReceiptShares', () => {
  const part = (
    receivedOn: string,
    amountPaise: number,
    feePaise = amountPaise * 10,
  ): ReceiptShare => ({
    receivedOn,
    dueOn: incentiveDueOn(receivedOn, 7),
    feePaise,
    amountPaise,
  });
  const row = (
    receiptOn: string,
    amountPaise: number,
    feePaise = amountPaise * 10,
  ) => ({
    receiptOn,
    amountPaise,
    feePaise,
  });

  it('raises every receipt day as its own part when nothing is held, and nothing for no receipts', () => {
    expect(
      unraisedReceiptShares([part('2026-11-02', 5), part('2026-11-03', 7)], []),
    ).toEqual([
      {
        receiptOn: '2026-11-02',
        dueOn: '2026-11-09',
        feePaise: 50,
        amountPaise: 5,
      },
      {
        receiptOn: '2026-11-03',
        dueOn: '2026-11-10',
        feePaise: 70,
        amountPaise: 7,
      },
    ]);
    expect(unraisedReceiptShares([], [])).toEqual([]);
  });

  it('raises nothing when the held rows already pay the whole', () => {
    expect(
      unraisedReceiptShares([part('2026-11-02', 10)], [row('2026-11-02', 10)]),
    ).toEqual([]);
  });

  it('raises the rest of a held day that grew on the next free day key, due that receipt day plus 7', () => {
    // 499,800 owed in all on 1 Dec, 249,900 already held for that day.
    expect(
      unraisedReceiptShares(
        [part('2026-12-01', 499_800, 9_996_000)],
        [row('2026-12-01', 249_900, 4_998_000)],
      ),
    ).toEqual([
      {
        receiptOn: '2026-12-02',
        dueOn: '2026-12-08',
        feePaise: 4_998_000,
        amountPaise: 249_900,
      },
    ]);
  });

  it('skips taken and receipt day keys for the rest, and caps new days at what is still owed', () => {
    const out = unraisedReceiptShares(
      [part('2026-11-02', 10), part('2026-11-03', 10), part('2026-11-05', 10)],
      [row('2026-11-02', 4), row('2026-11-04', 6)],
    );
    // 30 owed, 10 held: the 3rd and 5th raise 10 each, nothing is left for a rest row.
    expect(out.map((r) => [r.receiptOn, r.amountPaise])).toEqual([
      ['2026-11-03', 10],
      ['2026-11-05', 10],
    ]);
    const rest = unraisedReceiptShares(
      [part('2026-11-02', 10), part('2026-11-03', 10)],
      [row('2026-11-02', 4), row('2026-11-03', 10), row('2026-11-04', 1)],
    );
    // 20 owed, 15 held: the rest skips the held 3rd and 4th.
    expect(rest).toEqual([
      {
        receiptOn: '2026-11-05',
        dueOn: '2026-11-10',
        feePaise: 50,
        amountPaise: 5,
      },
    ]);
  });

  it('never raises more than owed when held rows sit on days no longer received (an archived receipt)', () => {
    expect(
      unraisedReceiptShares([part('2026-11-05', 10)], [row('2026-11-02', 10)]),
    ).toEqual([]);
    expect(
      unraisedReceiptShares([part('2026-11-05', 10)], [row('2026-11-02', 4)]),
    ).toEqual([
      {
        receiptOn: '2026-11-05',
        dueOn: '2026-11-12',
        feePaise: 60,
        amountPaise: 6,
      },
    ]);
  });

  it('releases odd paise in same-day parts that add up to the whole, once, and nothing when it runs again (T-2333a)', () => {
    const line = 1_000_001;
    const invoice = { totalPaise: 1_180_003, offsetPaise: 0 };
    const amountOf = (fee: number) => percentOfFeePaise(fee, 333);
    const held: { receiptOn: string; amountPaise: number; feePaise: number }[] =
      [];
    const receipts: { receivedOn: string; paise: number }[] = [];
    for (const paise of [333_337, 1, 499_999, 346_666]) {
      receipts.push({ receivedOn: '2026-11-10', paise });
      const parts = receiptsReleaseSchedule(line, invoice, receipts, amountOf);
      held.push(...unraisedReceiptShares(parts, held));
      const paid = held.reduce((sum, r) => sum + r.amountPaise, 0);
      expect(paid).toBe(parts.reduce((sum, p) => sum + p.amountPaise, 0));
      expect(unraisedReceiptShares(parts, held)).toEqual([]);
    }
    expect(held.reduce((sum, r) => sum + r.amountPaise, 0)).toBe(
      amountOf(line),
    );
    expect(new Set(held.map((r) => r.receiptOn)).size).toBe(held.length);
  });

  it('passes a part below one paisa through for the caller to count as no fee', () => {
    expect(unraisedReceiptShares([part('2026-11-02', 0, 1)], [])).toEqual([
      {
        receiptOn: '2026-11-02',
        dueOn: '2026-11-09',
        feePaise: 1,
        amountPaise: 0,
      },
    ]);
  });
});

describe('slabTopUp (D-22464)', () => {
  const row = (
    over: Partial<{
      status: string;
      amountPaise: number;
      amountBeforeDropPaise: number | null;
      heldAt: Date | null;
      topUpSeq: number;
    }> = {},
  ) => ({
    status: 'PENDING',
    amountPaise: 10_000,
    amountBeforeDropPaise: null,
    heldAt: null,
    topUpSeq: 0,
    ...over,
  });

  it('is nothing when nothing is held yet: the caller raises the first row', () => {
    expect(slabTopUp(24_000, [])).toBeNull();
  });

  it('raises the difference to what the whole month now pays, keyed one past the last row', () => {
    expect(slabTopUp(24_000, [row({ status: 'PAID' })])).toEqual({
      amountPaise: 14_000,
      topUpSeq: 1,
    });
    expect(
      slabTopUp(32_000, [
        row({ status: 'APPROVED' }),
        row({ amountPaise: 5_000, topUpSeq: 1 }),
      ]),
    ).toEqual({ amountPaise: 17_000, topUpSeq: 2 });
  });

  it('never lowers: a smaller or equal target (a leaver, a re-sweep) raises nothing', () => {
    expect(slabTopUp(10_000, [row()])).toBeNull();
    expect(slabTopUp(9_999, [row({ status: 'PAID' })])).toBeNull();
  });

  it('raises a 1 paise difference, and nothing below it', () => {
    expect(slabTopUp(10_001, [row()])).toEqual({
      amountPaise: 1,
      topUpSeq: 1,
    });
  });

  it('leaves a month decided by hand (rejected or cancelled) alone', () => {
    expect(slabTopUp(24_000, [row({ status: 'REJECTED' })])).toBeNull();
    expect(
      slabTopUp(24_000, [
        row({ status: 'PAID' }),
        row({ status: 'CANCELLED', topUpSeq: 1 }),
      ]),
    ).toBeNull();
  });

  it('leaves a held or drop-cut row alone: the drop rule owns it', () => {
    expect(slabTopUp(24_000, [row({ heldAt: new Date() })])).toBeNull();
    expect(
      slabTopUp(24_000, [
        row({ amountPaise: 5_000, amountBeforeDropPaise: 10_000 }),
      ]),
    ).toBeNull();
  });

  it('ignores a lapsed row in the sum and the key', () => {
    expect(
      slabTopUp(24_000, [row(), row({ status: 'LAPSED', topUpSeq: 3 })]),
    ).toEqual({ amountPaise: 14_000, topUpSeq: 1 });
  });

  it('is nothing when only lapsed rows are left', () => {
    expect(slabTopUp(24_000, [row({ status: 'LAPSED' })])).toBeNull();
  });
});
