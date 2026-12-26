import {
  clientOwesNothingWhere,
  SEAT_DECIDES_WHERE,
} from './commission-engine.js';
import {
  HELD_WHERE,
  PENDING_APPROVAL_WHERE,
  RELEASED_WHERE,
  payablePayoutIds,
  payoutBucketWhere,
} from './payout-buckets.js';
import { PAYABLE_BATCH, seatPaidPayoutIds } from './payout-earnings-read.js';

const TODAY = '2026-12-22';
const SCOPE = { vendorId: 'v1' };
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** An unpaid payout of ₹1,000 that waits for the client; `receipts` are the client's payments on an invoice of ₹10,000. */
function row(id: string, over: object = {}, receipts?: [string, number][]) {
  const invoiceLines = receipts
    ? [
        {
          id: `line-${id}`,
          invoice: {
            status: 'ISSUED',
            settledPaise: 0,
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
    events: [],
    liabilities: [],
    joining: { invoiceLines, submission: { invoiceLines: [] } },
    ...over,
  };
}

const db = (...pages: object[][]) => {
  const findMany = vi.fn();
  for (const page of pages) findMany.mockResolvedValueOnce(page);
  // No replacement credit notes unless a case says so.
  const invoiceLine = { findMany: vi.fn().mockResolvedValue([]) };
  return { vendorPayout: { findMany }, invoiceLine };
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

  it('lets a share the client will never pay for fall due by its own day (T-2545, D-22545)', async () => {
    const approved = [
      { status: 'APPROVED', clawbackPaise: 0, recoveredAt: null },
    ];
    const read = db(
      [
        row('free', { liabilities: approved }),
        row('fee-owed', { liabilities: approved }),
      ],
      [{ id: 'free' }],
    );
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: [], OVERDUE: ['free'] });
    const [first, second] = read.vendorPayout.findMany.mock.calls;
    expect(first[0].where.AND[1].OR).toContain(SEAT_DECIDES_WHERE);
    expect(second[0].where).toEqual({
      AND: [{ id: { in: ['free', 'fee-owed'] } }, clientOwesNothingWhere(0)],
    });
  });

  /** An approved liability, on a seat whose only invoice (₹10,000) has these figures and no receipt. */
  const dropped = { liabilities: [{ status: 'APPROVED', clawbackPaise: 0 }] };
  const invoiceOf = (
    id: string,
    over: object,
    receipts: [string, number][] = [],
  ) => {
    const [line] = row(id, {}, receipts).joining.invoiceLines;
    return [{ ...line, invoice: { ...line.invoice, ...over } }];
  };
  const own = (invoiceLines: object[], before?: object[]) => ({
    joining: {
      invoiceLines,
      submission: { invoiceLines: [] },
      ...(before && {
        replacementFor: {
          originalJoining: {
            invoiceLines: before,
            submission: { invoiceLines: [] },
          },
        },
      }),
    },
  });

  it('is not capped by a fully credited invoice on terms that do not wait for the client either (T-2545)', async () => {
    const credited = own(invoiceOf('x', { offsetPaise: 1_000_000 }));
    const read = db(
      [
        row('easy', { ...dropped, ...credited, needsClientPaid: false }),
        row('standard', { ...dropped, ...credited }),
      ],
      [{ id: 'easy' }, { id: 'standard' }],
    );
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: [], OVERDUE: ['easy', 'standard'] });
  });

  it('releases a free replacement by the invoice of the candidate it replaced, and only when paid (T-2545)', async () => {
    const paid = invoiceOf('a', {}, [['2026-12-01', 1_000_000]]);
    const read = db([
      row('c-paid', own([], paid)),
      row('c-unpaid', own([], invoiceOf('b', {}))),
      // It dropped too and is settled, but the seat is billed: no waiver is asked for.
      row('c-dropped', { ...dropped, ...own([], invoiceOf('d', {})) }),
    ]);
    await expect(
      payablePayoutIds(read as never, SCOPE, TODAY),
    ).resolves.toEqual({ DUE: [], OVERDUE: ['c-paid'] });
    expect(read.vendorPayout.findMany).toHaveBeenCalledTimes(1);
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

describe('seatPaidPayoutIds (T-2545, D-22545)', () => {
  it("gives the payouts whose seat's latest billed line is paid, or whose client owes nothing, and no other", async () => {
    const line = (id: string, settledPaise: number) => ({
      id,
      invoice: {
        status: 'ISSUED',
        totalPaise: 100,
        settledPaise,
        offsetPaise: 0,
        payments: [],
      },
    });
    const replaced = (own: object[], later: object[]) => ({
      joining: {
        invoiceLines: own,
        submission: { invoiceLines: [] },
        replacementCases: [
          {
            replacementJoining: {
              invoiceLines: later,
              submission: { invoiceLines: [] },
              replacementCases: [],
            },
          },
        ],
      },
    });
    const read = db(
      [
        row('later-paid', replaced([], [line('l-1', 100)])),
        row('later-unpaid', replaced([line('l-2', 100)], [line('l-3', 99)])),
        row('waived', { liabilities: [{ status: 'APPROVED' }] }),
        row('nobody-billed', replaced([], [])),
        row('earlier-paid', {
          joining: {
            invoiceLines: [],
            submission: { invoiceLines: [] },
            replacementFor: {
              originalJoining: {
                invoiceLines: [line('l-4', 100)],
                submission: { invoiceLines: [] },
              },
            },
          },
        }),
      ],
      [{ id: 'waived' }],
    );
    await expect(seatPaidPayoutIds(read as never, SCOPE)).resolves.toEqual([
      'later-paid',
      'waived',
      'earlier-paid',
    ]);
    expect(read.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
      AND: [SCOPE, SEAT_DECIDES_WHERE],
    });
  });

  it('leaves out a payout whose paid fee was credited back, in the filters and the tiles alike', async () => {
    const [line] = row('back', {}, [['2026-12-01', 1_000_000]]).joining
      .invoiceLines;
    const paid = {
      id: 'back',
      invoice: { ...line.invoice, settledPaise: 1_000_000 },
    };
    const joining = { invoiceLines: [paid], submission: { invoiceLines: [] } };
    const payableOf = async (
      ...[read, scope]: Parameters<typeof seatPaidPayoutIds>
    ) => (await payablePayoutIds(read, scope, TODAY)).OVERDUE;
    const note = {
      id: 'back',
      feePaise: 50,
      invoice: {
        creditDebitNotes: [{ invoiceLineId: null, subtotalPaise: 50 }],
        lines: [{ id: 'back', feePaise: 50 }],
      },
    };
    for (const read of [seatPaidPayoutIds, payableOf]) {
      const plain = db([row('p-1', { joining })]);
      await expect(read(plain as never, SCOPE)).resolves.toEqual(['p-1']);
      const credited = db([row('p-1', { joining })]);
      credited.invoiceLine.findMany.mockResolvedValue([note]);
      await expect(read(credited as never, SCOPE)).resolves.toEqual([]);
    }
  });

  it('reads every batch by cursor', async () => {
    const full = Array.from({ length: PAYABLE_BATCH }, (_, i) => row(`p-${i}`));
    const read = db(full, []);
    await expect(seatPaidPayoutIds(read as never, SCOPE)).resolves.toEqual([]);
    expect(read.vendorPayout.findMany.mock.calls[1][0]).toMatchObject({
      cursor: { id: `p-${PAYABLE_BATCH - 1}` },
      skip: 1,
    });
  });
});
