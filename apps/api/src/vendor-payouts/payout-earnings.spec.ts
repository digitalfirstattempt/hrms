import { describe, expect, it } from 'vitest';
import {
  addPayout,
  emptyBuckets,
  payoutBlockedBy,
  payoutOwnDay,
  payoutStanding,
  pressingBucket,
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
  dueOn: '2026-11-01',
  seatEligibleOn: null,
  replacementEndsOn: null,
  liabilityOpen: false,
  needsClientPaid: true,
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

  it('a percent-of-CTC payout splits like a flat one: half the fee paid releases half (T-1756)', () => {
    // Fee 1,00,000 paise plus 18 percent GST; 59,000 received pays half the fee.
    const invoice = {
      totalPaise: 118_000,
      offsetPaise: 0,
      receipts: [{ receivedOn: '2026-11-15', paise: 59_000 }],
    };
    expect(
      bucketsOf(
        { ...base, kind: 'PERCENT_OF_CTC', basisPoints: 1000, invoice },
        '2026-11-20',
      ),
    ).toEqual({ ...emptyBuckets(), expectedPaise: 50_000, duePaise: 50_000 });
  });

  it("a released part is not overdue before the payout's own due day or seat day", () => {
    const invoice = {
      totalPaise: 200_000,
      offsetPaise: 0,
      receipts: [{ receivedOn: '2026-11-10', paise: 100_000 }],
    };
    // 60 payout days: the client paid on day 10, and on day 18 the released half is due, not overdue.
    expect(
      bucketsOf({ ...base, dueOn: '2027-01-01', invoice }, '2026-11-20'),
    ).toEqual({ ...emptyBuckets(), expectedPaise: 50_000, duePaise: 50_000 });
    expect(
      bucketsOf({ ...base, dueOn: '2027-01-01', invoice }, '2027-01-02'),
    ).toEqual({
      ...emptyBuckets(),
      expectedPaise: 50_000,
      overduePaise: 50_000,
    });
    expect(
      bucketsOf(
        { ...base, seatEligibleOn: '2026-12-01', invoice },
        '2026-11-20',
      ),
    ).toEqual({ ...emptyBuckets(), expectedPaise: 50_000, duePaise: 50_000 });
  });

  it('a payout that does not wait for the client and has no invoice is due by its own days, not expected', () => {
    const free = { ...base, needsClientPaid: false, paidPaise: 10_000 };
    expect(bucketsOf({ ...free, dueOn: '2026-11-25' })).toEqual({
      ...emptyBuckets(),
      receivedPaise: 10_000,
      duePaise: 90_000,
    });
    expect(bucketsOf(free)).toEqual({
      ...emptyBuckets(),
      receivedPaise: 10_000,
      overduePaise: 90_000,
    });
    expect(
      bucketsOf({ ...free, seatEligibleOn: '2026-12-01' }, '2026-11-20'),
    ).toEqual({ ...emptyBuckets(), receivedPaise: 10_000, duePaise: 90_000 });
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

  it('adjusted is the signed adjustments plus the open claw-back, outside the five buckets (T-2304)', () => {
    const b = bucketsOf({
      ...base,
      adjustmentPaise: -10_000,
      openClawbackPaise: 4_000,
    });
    expect(b.adjustedPaise).toBe(-14_000);
    expect(b.expectedPaise).toBe(90_000);
  });

  it('adjusted counts a paid payout and skips a cancelled one (T-2304)', () => {
    expect(
      bucketsOf({
        ...base,
        status: 'PAID',
        paidPaise: 90_000,
        adjustmentPaise: -10_000,
      }).adjustedPaise,
    ).toBe(-10_000);
    expect(
      bucketsOf({ ...base, status: 'CANCELLED', adjustmentPaise: -10_000 })
        .adjustedPaise,
    ).toBe(0);
  });
});

/** The timeline's "Payout eligible" step: something is payable. */
const payoutEligible = (...args: Parameters<typeof payoutStanding>) =>
  payoutStanding(...args).payablePaise > 0;

describe('payoutEligible (T-2396): the timeline step agrees with the Payouts tiles', () => {
  const invoice = (paise: number, receivedOn = '2026-11-15') => ({
    totalPaise: 200_000,
    offsetPaise: 0,
    receipts: paise > 0 ? [{ receivedOn, paise }] : [],
  });

  it('is false while the client has not paid: no invoice yet, or an invoice with no receipt (all expected), even past the due day', () => {
    expect(payoutEligible(base, '2026-12-31')).toBe(false);
    expect(payoutEligible({ ...base, invoice: invoice(0) }, '2026-12-31')).toBe(
      false,
    );
    expect(bucketsOf(base).expectedPaise).toBe(100_000);
  });

  it('is true once a receipt releases a part, due or overdue', () => {
    const paid = { ...base, invoice: invoice(100_000) };
    expect(payoutEligible(paid, '2026-11-20')).toBe(true);
    expect(payoutEligible(paid, '2026-11-23')).toBe(true);
    expect(
      payoutEligible({ ...base, invoice: invoice(200_000) }, '2026-11-20'),
    ).toBe(true);
  });

  it('is true for a payout that does not wait for the client and has no invoice, before and after its due day', () => {
    const free = { ...base, needsClientPaid: false };
    expect(payoutEligible(free, '2026-10-01')).toBe(true);
    expect(payoutEligible(free, '2026-11-20')).toBe(true);
  });

  it('is false on hold, paid, cancelled, and when nothing is left to pay', () => {
    const released = { ...base, invoice: invoice(200_000) };
    expect(
      payoutEligible(
        { ...released, heldAt: new Date('2026-11-16T00:00:00.000Z') },
        '2026-11-20',
      ),
    ).toBe(false);
    expect(
      payoutEligible(
        { ...released, status: 'PAID', paidPaise: 100_000 },
        '2026-11-20',
      ),
    ).toBe(false);
    expect(
      payoutEligible({ ...released, status: 'CANCELLED' }, '2026-11-20'),
    ).toBe(false);
    expect(
      payoutEligible({ ...released, paidPaise: 100_000 }, '2026-11-20'),
    ).toBe(false);
    expect(payoutEligible({ ...released, amountPaise: 0 }, '2026-11-20')).toBe(
      false,
    );
  });

  it('is false while the released part is already paid and the rest is only expected', () => {
    expect(
      payoutEligible(
        { ...base, invoice: invoice(100_000), paidPaise: 50_000 },
        '2026-11-20',
      ),
    ).toBe(false);
  });
});

describe('payoutStanding bucket (T-2412)', () => {
  const payoutBucket = (...args: Parameters<typeof payoutStanding>) =>
    payoutStanding(...args).bucket;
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
    replacementEndsOn: null,
    liabilityOpen: false,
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

  describe('payableOn, the day the payable part falls due (T-2507)', () => {
    it.each([
      ['cancelled', p({ status: 'CANCELLED' })],
      ['paid', p({ status: 'PAID', paidPaise: 500_000 })],
      ['on hold', p({ heldAt: new Date(), dueOn: '2026-11-01' })],
      [
        'waiting for the client',
        p({ needsClientPaid: true, dueOn: '2026-11-01' }),
      ],
    ])('is null when %s', (_name, payout) => {
      expect(payoutStanding(payout, TODAY).payableOn).toBeNull();
    });

    it('is its own day, or the later seat day, with no client wait', () => {
      expect(payoutStanding(p(), TODAY).payableOn).toBe('2026-12-20');
      expect(
        payoutStanding(p({ seatEligibleOn: '2026-12-28' }), TODAY),
      ).toMatchObject({ bucket: 'DUE', payableOn: '2026-12-28' });
    });

    it('is 7 days after the receipt when that is later than its own day', () => {
      expect(
        payoutStanding(
          p({ dueOn: '2026-11-01', invoice: invoice('2026-12-10') }),
          TODAY,
        ),
      ).toMatchObject({ bucket: 'DUE', payableOn: '2026-12-17' });
      expect(
        payoutStanding(
          p({ dueOn: '2027-01-20', invoice: invoice('2026-12-10') }),
          TODAY,
        ).payableOn,
      ).toBe('2027-01-20');
    });

    it('is the first unpaid release when an earlier one is paid', () => {
      const twice = {
        totalPaise: 10_000_000,
        offsetPaise: 0,
        receipts: [
          { receivedOn: '2026-11-01', paise: 5_000_000 },
          { receivedOn: '2026-12-10', paise: 5_000_000 },
        ],
      };
      const over = { dueOn: '2026-10-01', invoice: twice };
      expect(payoutStanding(p(over), TODAY)).toMatchObject({
        bucket: 'OVERDUE',
        payableOn: '2026-11-08',
      });
      expect(
        payoutStanding(p({ ...over, paidPaise: 250_000 }), TODAY),
      ).toMatchObject({ bucket: 'DUE', payableOn: '2026-12-17' });
    });
  });
});

describe('the replacement period and an open review (T-2508, D-22508c, over D-390)', () => {
  /** The client paid all of it on 1 Nov, so by the receipt alone it was overdue from 9 Nov. */
  const released: PayoutForEarnings = {
    ...base,
    replacementEndsOn: '2026-11-19',
    invoice: {
      totalPaise: 200_000,
      offsetPaise: 0,
      receipts: [{ receivedOn: '2026-11-01', paise: 200_000 }],
    },
  };

  it('its own day is the latest of the due day, the seat day and the day the period is over', () => {
    const days = {
      dueOn: '2026-11-01',
      seatEligibleOn: '2026-11-05',
      replacementEndsOn: '2026-11-19',
    };
    expect(payoutOwnDay(days)).toBe('2026-11-20');
    expect(payoutOwnDay({ ...days, seatEligibleOn: '2026-12-01' })).toBe(
      '2026-12-01',
    );
    expect(payoutOwnDay({ ...days, replacementEndsOn: null })).toBe(
      '2026-11-05',
    );
    expect(
      payoutOwnDay({
        ...days,
        seatEligibleOn: null,
        replacementEndsOn: null,
      }),
    ).toBe('2026-11-01');
  });

  it('is Expected to the last day of the period, Due on the day it is over, Overdue the day after', () => {
    expect(payoutStanding(released, '2026-11-19')).toEqual({
      bucket: 'EXPECTED',
      payableOn: '2026-11-20',
      payablePaise: 0,
      expectedPaise: 100_000,
      waitsFor: 'REPLACEMENT_PERIOD',
    });
    expect(payoutStanding(released, '2026-11-20')).toEqual({
      bucket: 'DUE',
      payableOn: '2026-11-20',
      payablePaise: 100_000,
      expectedPaise: 0,
      waitsFor: null,
    });
    expect(payoutStanding(released, '2026-11-21')).toMatchObject({
      bucket: 'OVERDUE',
      payableOn: '2026-11-20',
    });
  });

  it('holds back a payout that does not wait for the client too', () => {
    const free = { ...released, invoice: null, needsClientPaid: false };
    expect(payoutStanding(free, '2026-11-19')).toMatchObject({
      bucket: 'EXPECTED',
      payableOn: '2026-11-20',
      waitsFor: 'REPLACEMENT_PERIOD',
    });
  });

  it('is Expected with no day while a liability is undecided, even after the period', () => {
    const review = { ...released, liabilityOpen: true };
    expect(payoutStanding(review, '2026-12-31')).toEqual({
      bucket: 'EXPECTED',
      payableOn: null,
      payablePaise: 0,
      expectedPaise: 100_000,
      waitsFor: 'REVIEW',
    });
    expect(payoutBlockedBy(review, '2026-12-31')).toBe('REVIEW');
    expect(payoutBlockedBy(released, '2026-11-20')).toBeNull();
  });

  it('waits for the client first when no receipt covers what is left', () => {
    expect(
      payoutStanding({ ...released, invoice: null }, '2026-11-10'),
    ).toMatchObject({ payableOn: null, waitsFor: 'CLIENT' });
    // Half was released and paid: the rest needs the client's next payment.
    expect(
      payoutStanding(
        {
          ...released,
          paidPaise: 50_000,
          invoice: {
            totalPaise: 200_000,
            offsetPaise: 0,
            receipts: [{ receivedOn: '2026-11-01', paise: 100_000 }],
          },
        },
        '2026-11-10',
      ),
    ).toMatchObject({ payableOn: null, waitsFor: 'CLIENT' });
  });

  it('keeps what is paid received, and hold over the period', () => {
    expect(bucketsOf({ ...released, paidPaise: 40_000 }, '2026-11-10')).toEqual(
      { ...emptyBuckets(), receivedPaise: 40_000, expectedPaise: 60_000 },
    );
    expect(
      payoutStanding({ ...released, heldAt: new Date() }, '2026-11-10'),
    ).toMatchObject({ bucket: 'HELD', expectedPaise: 0, waitsFor: null });
  });

  it('splits a part-released payout: what is due now and what still waits for the client', () => {
    expect(
      payoutStanding(
        {
          ...released,
          invoice: {
            totalPaise: 200_000,
            offsetPaise: 0,
            receipts: [{ receivedOn: '2026-11-01', paise: 100_000 }],
          },
        },
        '2026-11-25',
      ),
    ).toEqual({
      bucket: 'OVERDUE',
      payableOn: '2026-11-20',
      payablePaise: 50_000,
      expectedPaise: 50_000,
      waitsFor: 'CLIENT',
    });
  });

  it('gives a cancelled payout nothing', () => {
    expect(
      payoutStanding({ ...released, status: 'CANCELLED' }, '2026-11-25'),
    ).toEqual({
      bucket: null,
      payableOn: null,
      payablePaise: 0,
      expectedPaise: 0,
      waitsFor: null,
    });
  });
});

describe('pressingBucket', () => {
  it.each([
    [
      { overduePaise: 1, duePaise: 1, heldPaise: 1, expectedPaise: 1 },
      'OVERDUE',
    ],
    [{ duePaise: 1, heldPaise: 1, expectedPaise: 1 }, 'DUE'],
    [{ heldPaise: 1, expectedPaise: 1 }, 'HELD'],
    [{ expectedPaise: 1, receivedPaise: 1 }, 'EXPECTED'],
    [{ receivedPaise: 1 }, 'RECEIVED'],
    [{}, 'RECEIVED'],
  ] as const)('%j is %s', (over, bucket) => {
    expect(pressingBucket({ ...emptyBuckets(), ...over })).toBe(bucket);
  });
});
