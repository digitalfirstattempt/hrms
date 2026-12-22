import {
  HELD_WHERE,
  PAYABLE_BATCH,
  PENDING_APPROVAL_WHERE,
  RELEASED_WHERE,
  payablePayoutIds,
  payoutBucketWhere,
} from './payout-buckets.js';

const TODAY = '2026-12-22';
const SCOPE = { vendorId: 'v1' };
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** An unpaid payout of ₹1,000 that waits for the client; `receipts` are the client's payments on an invoice of ₹10,000. */
function row(id: string, over: object = {}, receipts?: [string, number][]) {
  const invoiceLines = receipts
    ? [
        {
          invoice: {
            totalPaise: 1_000_000,
            offsetPaise: 0,
            payments: receipts.map(([on, paise]) => ({
              receivedOn: day(on),
              amountPaise: paise,
              tdsPaise: 0,
            })),
          },
        },
      ]
    : [];
  return {
    id,
    status: 'DUE',
    heldAt: null,
    kind: 'FIXED',
    basisPoints: null,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: day('2026-12-01'),
    seatEligibleOn: null,
    replacementEndsOn: null,
    needsClientPaid: true,
    liabilities: [],
    joining: { invoiceLines, submission: { invoiceLines: [] } },
    ...over,
  };
}

const db = (...pages: object[][]) => {
  const findMany = vi.fn();
  for (const page of pages) findMany.mockResolvedValueOnce(page);
  return { vendorPayout: { findMany } };
};

describe('payablePayoutIds (T-2507c)', () => {
  it('leaves out a payout that waits for the client, however old its day by the terms is', async () => {
    const read = db([row('no-invoice'), row('unpaid-invoice', {}, [])]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: [], OVERDUE: [] });
  });

  it('is overdue from the eighth day after the client paid, and due until then', async () => {
    const read = db([
      row('late', {}, [['2026-12-14', 1_000_000]]),
      row('last-day', {}, [['2026-12-15', 1_000_000]]),
      row('part-released', {}, [['2026-12-01', 500_000]]),
    ]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({
      DUE: ['last-day'],
      OVERDUE: ['late', 'part-released'],
    });
  });

  it("goes by the vendor's own day when the payout does not wait for the client", async () => {
    const free = { needsClientPaid: false };
    const read = db([
      row('yesterday', { ...free, dueOn: day('2026-12-21') }),
      row('today', { ...free, dueOn: day(TODAY) }),
      row('seat', { ...free, seatEligibleOn: day('2026-12-30') }),
    ]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: ['today', 'seat'], OVERDUE: ['yesterday'] });
  });

  it('leaves out a payout whose released part is paid', async () => {
    const read = db([
      row('part-paid', { paidPaise: 50_000 }, [['2026-12-01', 500_000]]),
    ]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: [], OVERDUE: [] });
  });

  it('leaves out a payout inside its replacement period or under review, however old the receipt (T-2508)', async () => {
    const paid: [string, number][] = [['2026-12-01', 1_000_000]];
    const read = db([
      row('inside', { replacementEndsOn: day(TODAY) }, paid),
      row('over', { replacementEndsOn: day('2026-12-21') }, paid),
      row(
        'review',
        { liabilities: [{ status: 'PROPOSED', clawbackPaise: null }] },
        paid,
      ),
      row(
        'decided',
        { liabilities: [{ status: 'APPROVED', clawbackPaise: 1 }] },
        paid,
      ),
    ]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: ['over'], OVERDUE: ['decided'] });
  });

  it("reads every batch under the caller's scope, only unpaid payouts that are not held", async () => {
    const full = Array.from({ length: PAYABLE_BATCH }, (_, i) =>
      row(`p${i}`, { needsClientPaid: false }),
    );
    const read = db(full, [row('last', { needsClientPaid: false })]);
    const ids = await payablePayoutIds(read as never, SCOPE, TODAY);
    expect(ids.OVERDUE).toHaveLength(PAYABLE_BATCH + 1);
    const { findMany } = read.vendorPayout;
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0][0].where.AND[0]).toBe(SCOPE);
    expect(findMany.mock.calls[0][0].where.AND[1]).toMatchObject({
      status: 'DUE',
      heldAt: null,
    });
    expect(findMany.mock.calls[1][0]).toMatchObject({
      cursor: { id: `p${PAYABLE_BATCH - 1}` },
      skip: 1,
    });
  });
});

describe('payoutBucketWhere', () => {
  it('filters Due and Overdue by the payouts that stand there', async () => {
    const rows = [
      row('late', {}, [['2026-12-01', 1_000_000]]),
      row('new', {}, [['2026-12-20', 1_000_000]]),
    ];
    await expect(
      payoutBucketWhere(db(rows) as never, SCOPE, 'OVERDUE', TODAY),
    ).resolves.toEqual({ id: { in: ['late'] } });
    await expect(
      payoutBucketWhere(db(rows) as never, SCOPE, 'DUE', TODAY),
    ).resolves.toEqual({ id: { in: ['new'] } });
  });

  it('expects every other unpaid payout that is not held, so the counts add up to unpaid (T-2508)', async () => {
    const rows = [
      row('late', {}, [['2026-12-01', 1_000_000]]),
      row('new', {}, [['2026-12-20', 1_000_000]]),
      row('waits'),
    ];
    await expect(
      payoutBucketWhere(db(rows) as never, SCOPE, 'EXPECTED', TODAY),
    ).resolves.toEqual({
      status: 'DUE',
      heldAt: null,
      id: { notIn: ['new', 'late'] },
    });
  });

  it('needs no read for pending approval, on hold and paid', async () => {
    const read = db();
    await expect(
      payoutBucketWhere(read as never, SCOPE, 'PENDING_APPROVAL', TODAY),
    ).resolves.toEqual(PENDING_APPROVAL_WHERE);
    await expect(
      payoutBucketWhere(read as never, SCOPE, 'RELEASED', TODAY),
    ).resolves.toEqual(RELEASED_WHERE);
    await expect(
      payoutBucketWhere(read as never, SCOPE, 'HELD', TODAY),
    ).resolves.toEqual(HELD_WHERE);
    expect(read.vendorPayout.findMany).not.toHaveBeenCalled();
  });
});
