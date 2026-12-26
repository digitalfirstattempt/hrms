import type { Prisma } from '../generated/prisma/client.js';
import {
  liabilityToRecord,
  type LiabilityToRecordRow,
  liabilityToRecordWhere,
  liabilityResponse,
  vendorPayoutCode,
} from './payout-liability.js';

type Row = Parameters<typeof liabilityResponse>[0];

const PERSON = { id: 'u-1', name: 'Deepa', role: 'BOSS' as const };

/** A decided liability of ₹800 on a payout, as `LIABILITY_SELECT` reads it. */
function row(over: Partial<Row> = {}): Row {
  return {
    id: 'l-1',
    reason: 'DROPOUT',
    rule: 'PRO_RATA',
    droppedOn: new Date('2026-12-01T00:00:00.000Z'),
    daysServed: 10,
    periodDays: 30,
    amountPaise: 80_000,
    status: 'APPROVED',
    note: null,
    recordedBy: PERSON,
    createdAt: new Date('2026-12-02T06:00:00.000Z'),
    decidedBy: PERSON,
    decidedAt: new Date('2026-12-03T06:00:00.000Z'),
    decisionNote: null,
    reducedPaise: 30_000,
    clawbackPaise: 50_000,
    recoveredAt: null,
    recoveredBy: null,
    recoveryNote: null,
    nettedAdjustment: null,
    offsets: [],
    ...over,
  };
}

describe('liabilityResponse', () => {
  it('has no netted payout code when nothing was netted, else the code number', () => {
    expect(liabilityResponse(row()).nettedIntoPayoutCode).toBeNull();
    expect(
      liabilityResponse(row({ nettedAdjustment: { payout: { code: 42 } } }))
        .nettedIntoPayoutCode,
    ).toBe(42);
  });

  it('remaining is 0 once recovered, else the claw-back less the offsets', () => {
    expect(
      liabilityResponse(row({ recoveredAt: new Date('2026-12-05T00:00:00Z') }))
        .remainingPaise,
    ).toBe(0);
    expect(liabilityResponse(row()).remainingPaise).toBe(50_000);
    const offset = {
      id: 'o-1',
      offsetPaise: 20_000,
      balanceAfterPaise: 30_000,
      createdAt: new Date('2026-12-04T06:00:00.000Z'),
      payout: { code: 9 },
      by: PERSON,
    };
    expect(liabilityResponse(row({ offsets: [offset] })).remainingPaise).toBe(
      30_000,
    );
  });

  it('maps each offset to its code, ISO time and person', () => {
    const offset = {
      id: 'o-1',
      offsetPaise: 20_000,
      balanceAfterPaise: 30_000,
      createdAt: new Date('2026-12-04T06:00:00.000Z'),
      payout: { code: 9 },
      by: PERSON,
    };
    expect(liabilityResponse(row({ offsets: [offset] })).offsets).toEqual([
      {
        id: 'o-1',
        payoutCode: 9,
        offsetPaise: 20_000,
        balanceAfterPaise: 30_000,
        at: '2026-12-04T06:00:00.000Z',
        by: PERSON,
      },
    ]);
    expect(liabilityResponse(row()).offsets).toEqual([]);
  });

  it('turns timestamps to ISO strings and keeps an undecided or open one null', () => {
    const open = liabilityResponse(
      row({ status: 'PROPOSED', decidedAt: null, decidedBy: null }),
    );
    expect(open.decidedAt).toBeNull();
    expect(open.recoveredAt).toBeNull();
    const done = liabilityResponse(
      row({ recoveredAt: new Date('2026-12-05T06:00:00.000Z') }),
    );
    expect(done.decidedAt).toBe('2026-12-03T06:00:00.000Z');
    expect(done.recoveredAt).toBe('2026-12-05T06:00:00.000Z');
  });

  it('gives the dropped day as YYYY-MM-DD and the record time as recordedAt, without the raw keys', () => {
    const res = liabilityResponse(row());
    expect(res.droppedOn).toBe('2026-12-01');
    expect(res.recordedAt).toBe('2026-12-02T06:00:00.000Z');
    expect(res).not.toHaveProperty('createdAt');
    expect(res).not.toHaveProperty('nettedAdjustment');
  });
});

describe('vendorPayoutCode', () => {
  it('pads to four digits and keeps longer codes whole', () => {
    expect(vendorPayoutCode(0)).toBe('VPY-0000');
    expect(vendorPayoutCode(1)).toBe('VPY-0001');
    expect(vendorPayoutCode(9999)).toBe('VPY-9999');
    expect(vendorPayoutCode(10000)).toBe('VPY-10000');
  });
});

describe('"Liability to record": the filter and its row twin (D-926, T-2546b)', () => {
  const fields = {
    replacementEndsOn: 'replacementEndsOn',
  } as unknown as Prisma.VendorPayoutFieldRefs;
  const client = (dropPayoutRule: string) => ({
    joining: { submission: { requirement: { client: { dropPayoutRule } } } },
  });

  it('the filter: dropped, not cancelled, no liability at all, and the client rule leaves something owed', () => {
    expect(liabilityToRecordWhere(fields)).toEqual({
      droppedInPeriodOn: { not: null },
      status: { not: 'CANCELLED' },
      liabilities: { none: {} },
      OR: [
        client('ZERO'),
        {
          ...client('PRO_RATA'),
          droppedInPeriodOn: { lt: 'replacementEndsOn' },
        },
      ],
    });
  });

  const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
  const row = (over: Partial<LiabilityToRecordRow>): LiabilityToRecordRow => ({
    status: 'PAID',
    droppedInPeriodOn: day('2026-12-01'),
    replacementEndsOn: day('2027-01-30'),
    liabilities: 0,
    clientRule: 'PRO_RATA',
    ...over,
  });

  it.each([
    ['Pro rata inside the period', {}, true],
    [
      'Pro rata the day before the last',
      { droppedInPeriodOn: day('2027-01-29') },
      true,
    ],
    [
      'Pro rata on the last day',
      { droppedInPeriodOn: day('2027-01-30') },
      false,
    ],
    ['Pro rata with no period', { replacementEndsOn: null }, false],
    [
      'Zero on the last day still owes everything',
      { clientRule: 'ZERO', droppedInPeriodOn: day('2027-01-30') },
      true,
    ],
    ['Full owes nothing on any day', { clientRule: 'FULL' }, false],
    ['a part-paid one', { status: 'DUE' }, true],
    ['a cancelled one', { status: 'CANCELLED' }, false],
    ['one with a liability, rejected too', { liabilities: 1 }, false],
    ['not dropped', { droppedInPeriodOn: null }, false],
  ] as [string, Partial<LiabilityToRecordRow>, boolean][])(
    'the row flag: %s',
    (_name, over, flagged) => {
      expect(liabilityToRecord(row(over))).toBe(flagged);
    },
  );
});
