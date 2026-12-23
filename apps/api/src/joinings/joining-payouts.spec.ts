import type { Role } from '@fa/shared';
import {
  LIVE_INCENTIVE_STATUSES,
  shapeJoiningAmounts,
  shapePayouts,
  type FeePiece,
  type IncentivePiece,
  type VendorPayoutPiece,
} from './joining-payouts.js';

const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const FEE: FeePiece = {
  amountPaise: 12_000_000,
  basis: 'JD_PERCENT',
  missing: null,
  fromSnapshot: true,
};
const incentive = (over: Partial<IncentivePiece> = {}): IncentivePiece => ({
  id: 'inc-1',
  status: 'PENDING',
  amountPaise: 500_000,
  dueOn: new Date('2026-12-02T00:00:00.000Z'),
  ruleName: 'Per joining',
  recipient: { id: 'rec', name: 'Deepa' },
  heldAt: null,
  ...over,
});
const payout = (over: Partial<VendorPayoutPiece> = {}): VendorPayoutPiece => ({
  id: 'vp-1',
  status: 'DUE',
  amountPaise: 1_000_000,
  adjustmentPaise: -100_000,
  paidPaise: 200_000,
  dueOn: new Date('2026-12-31T00:00:00.000Z'),
  vendor: { id: 'v', name: 'Deepa Vendors' },
  ...over,
});

describe('shapePayouts (T-2366)', () => {
  it.each<Role>(['BOSS', 'MANAGER', 'ACCOUNTS'])(
    'gives a %s all three payouts',
    (role) => {
      const shaped = shapePayouts(role, JOINING, {
        fee: FEE,
        incentives: [incentive()],
        vendorPayout: payout(),
        expected: [],
        inMonthlySlab: false,
      });
      expect(shaped).toEqual({
        joiningId: JOINING,
        incentiveState: 'RAISED',
        incentives: [
          {
            id: 'inc-1',
            status: 'PENDING',
            amountPaise: 500_000,
            dueOn: '2026-12-02',
            ruleName: 'Per joining',
            recipient: { id: 'rec', name: 'Deepa' },
            held: false,
          },
        ],
        expected: [],
        inMonthlySlab: false,
        clientFee: FEE,
        vendorPayout: {
          id: 'vp-1',
          status: 'DUE',
          // Owed is the amount plus its adjustments; outstanding takes the payments off.
          amountPaise: 900_000,
          outstandingPaise: 700_000,
          dueOn: '2026-12-31',
          vendor: { id: 'v', name: 'Deepa Vendors' },
        },
      });
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'leaves the fee and vendor payout keys out for a %s, even when pieces are passed',
    (role) => {
      const shaped = shapePayouts(role, JOINING, {
        fee: FEE,
        incentives: [incentive()],
        vendorPayout: payout(),
        expected: [],
        inMonthlySlab: false,
      });
      expect(shaped).not.toHaveProperty('clientFee');
      expect(shaped).not.toHaveProperty('vendorPayout');
      expect(shaped.incentives).toHaveLength(1);
      expect(shaped.incentiveState).toBe('RAISED');
    },
  );

  it('says NOT_RAISED with an empty list when no incentive is raised yet', () => {
    const shaped = shapePayouts('RECRUITER', JOINING, {
      fee: null,
      incentives: [],
      vendorPayout: null,
      expected: [],
      inMonthlySlab: false,
    });
    expect(shaped).toEqual({
      joiningId: JOINING,
      incentiveState: 'NOT_RAISED',
      incentives: [],
      expected: [],
      inMonthlySlab: false,
    });
  });

  it('gives a null vendor payout (key kept) when the joining has none', () => {
    const shaped = shapePayouts('BOSS', JOINING, {
      fee: FEE,
      incentives: [],
      vendorPayout: null,
      expected: [],
      inMonthlySlab: false,
    });
    expect(shaped).toHaveProperty('vendorPayout', null);
    expect(shaped.incentiveState).toBe('NOT_RAISED');
  });

  it('passes a fee with no amount and the missing joining value through', () => {
    const missing: FeePiece = {
      amountPaise: null,
      basis: null,
      missing: 'OFFERED_CTC',
      fromSnapshot: false,
    };
    const shaped = shapePayouts('MANAGER', JOINING, {
      fee: missing,
      incentives: [],
      vendorPayout: null,
      expected: [],
      inMonthlySlab: false,
    });
    expect(shaped.clientFee).toEqual(missing);
  });

  it('a fee not read for an all-payouts role shows as no amount, never zero', () => {
    const shaped = shapePayouts('BOSS', JOINING, {
      fee: null,
      incentives: [],
      vendorPayout: null,
      expected: [],
      inMonthlySlab: false,
    });
    expect(shaped.clientFee).toEqual({
      amountPaise: null,
      basis: null,
      missing: null,
      fromSnapshot: false,
    });
  });

  it('marks a held incentive and keeps every status (approved, paid, lapsed)', () => {
    const shaped = shapePayouts('TL', JOINING, {
      fee: null,
      incentives: [
        incentive({ id: 'a', status: 'APPROVED', heldAt: new Date() }),
        incentive({ id: 'b', status: 'PAID' }),
        incentive({ id: 'c', status: 'LAPSED' }),
      ],
      vendorPayout: null,
      expected: [],
      inMonthlySlab: false,
    });
    expect(shaped.incentives.map((i) => [i.status, i.held])).toEqual([
      ['APPROVED', true],
      ['PAID', false],
      ['LAPSED', false],
    ]);
  });

  it('a cancelled payout has nothing outstanding; a paid one has zero left', () => {
    const cancelled = shapePayouts('BOSS', JOINING, {
      fee: FEE,
      incentives: [],
      expected: [],
      inMonthlySlab: false,
      vendorPayout: payout({ status: 'CANCELLED' }),
    });
    expect(cancelled.vendorPayout?.outstandingPaise).toBe(0);
    const paid = shapePayouts('BOSS', JOINING, {
      fee: FEE,
      incentives: [],
      expected: [],
      inMonthlySlab: false,
      vendorPayout: payout({
        status: 'PAID',
        adjustmentPaise: 0,
        paidPaise: 1_000_000,
      }),
    });
    expect(paid.vendorPayout).toMatchObject({
      amountPaise: 1_000_000,
      outstandingPaise: 0,
    });
  });
});

describe('shapeJoiningAmounts (T-2464, D-22464a)', () => {
  const pieces = (
    over: Partial<Parameters<typeof shapeJoiningAmounts>[0]> = {},
  ) => ({
    clientFeePaise: 12_000_000 as number | null,
    paymentTermsDays: null as number | null,
    clientCreditDays: 30 as number | null,
    defaultDueDays: 15,
    vendorPayout: { amountPaise: 1_000_000, adjustmentPaise: 0 } as {
      amountPaise: number;
      adjustmentPaise: number;
    } | null,
    incentivePaise: 500_000,
    ...over,
  });

  it('gives the fee, the vendor amount plus its adjustment and the incentive sum', () => {
    expect(
      shapeJoiningAmounts(
        pieces({
          vendorPayout: { amountPaise: 1_000_000, adjustmentPaise: -250_000 },
        }),
      ),
    ).toEqual({
      clientFeePaise: 12_000_000,
      vendorPayoutPaise: 750_000,
      incentivePaise: 500_000,
      paymentTermsDays: 30,
    });
  });

  it('keeps zero paise as 0, never null', () => {
    const res = shapeJoiningAmounts(
      pieces({
        clientFeePaise: 0,
        vendorPayout: { amountPaise: 0, adjustmentPaise: 0 },
        incentivePaise: 0,
      }),
    );
    expect(res.clientFeePaise).toBe(0);
    expect(res.vendorPayoutPaise).toBe(0);
    expect(res.incentivePaise).toBe(0);
  });

  it('no incentive raised is null, not zero (T-2514)', () => {
    expect(
      shapeJoiningAmounts(pieces({ incentivePaise: null })).incentivePaise,
    ).toBeNull();
  });

  it('a fee that cannot be priced and no vendor payout stay null', () => {
    const res = shapeJoiningAmounts(
      pieces({ clientFeePaise: null, vendorPayout: null }),
    );
    expect(res.clientFeePaise).toBeNull();
    expect(res.vendorPayoutPaise).toBeNull();
  });

  it('the JD payment terms win over the client credit days', () => {
    expect(
      shapeJoiningAmounts(
        pieces({ paymentTermsDays: 45, clientCreditDays: 30 }),
      ).paymentTermsDays,
    ).toBe(45);
    expect(
      shapeJoiningAmounts(pieces({ paymentTermsDays: 0, clientCreditDays: 30 }))
        .paymentTermsDays,
    ).toBe(0);
  });

  it('falls back to the client credit days, then the agency default the invoice uses (T-2508)', () => {
    expect(
      shapeJoiningAmounts(pieces({ clientCreditDays: 60 })).paymentTermsDays,
    ).toBe(60);
    expect(
      shapeJoiningAmounts(pieces({ clientCreditDays: null })).paymentTermsDays,
    ).toBe(15);
  });

  it('sums only pending, approved and paid incentives', () => {
    expect(LIVE_INCENTIVE_STATUSES).toEqual(['PENDING', 'APPROVED', 'PAID']);
  });
});
