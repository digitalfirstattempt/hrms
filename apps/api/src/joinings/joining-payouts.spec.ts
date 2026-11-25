import type { Role } from '@fa/shared';
import {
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
    });
    expect(shaped).toEqual({
      joiningId: JOINING,
      incentiveState: 'NOT_RAISED',
      incentives: [],
    });
  });

  it('gives a null vendor payout (key kept) when the joining has none', () => {
    const shaped = shapePayouts('BOSS', JOINING, {
      fee: FEE,
      incentives: [],
      vendorPayout: null,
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
    });
    expect(shaped.clientFee).toEqual(missing);
  });

  it('a fee not read for an all-payouts role shows as no amount, never zero', () => {
    const shaped = shapePayouts('BOSS', JOINING, {
      fee: null,
      incentives: [],
      vendorPayout: null,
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
      vendorPayout: payout({ status: 'CANCELLED' }),
    });
    expect(cancelled.vendorPayout?.outstandingPaise).toBe(0);
    const paid = shapePayouts('BOSS', JOINING, {
      fee: FEE,
      incentives: [],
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
