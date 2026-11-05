import { commissionOf, eligibilityWhere } from './commission-engine.js';

const due = {
  status: 'DUE',
  amountPaise: 4_998_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: '2026-12-03',
  joiningDate: '2026-11-03',
  replacementDays: null,
} as const;

describe('commissionOf', () => {
  it('is not yet due before the due day', () => {
    expect(commissionOf(due, '2026-12-02').eligibility).toBe('NOT_YET_DUE');
  });

  it('is eligible on the due day and after it', () => {
    expect(commissionOf(due, '2026-12-03').eligibility).toBe('ELIGIBLE');
    expect(commissionOf(due, '2027-03-01').eligibility).toBe('ELIGIBLE');
  });

  it('stays eligible after a part payment while something is owed', () => {
    const part = { ...due, paidPaise: 1_000_000 };
    expect(commissionOf(part, '2026-12-10').eligibility).toBe('ELIGIBLE');
  });

  it('stays eligible after a negative adjustment on a part-paid payout', () => {
    const adjusted = {
      ...due,
      adjustmentPaise: -500_000,
      paidPaise: 1_000_000,
    };
    expect(commissionOf(adjusted, '2026-12-10').eligibility).toBe('ELIGIBLE');
  });

  it('is eligible on the due day when a payment was reversed', () => {
    // A reversed payment leaves paidPaise at 0: the payout is plain DUE again.
    expect(commissionOf(due, due.dueOn).eligibility).toBe('ELIGIBLE');
    expect(commissionOf(due, '2026-12-02').eligibility).toBe('NOT_YET_DUE');
  });

  it('is settled once paid and cancelled once cancelled', () => {
    const paid = { ...due, status: 'PAID', paidPaise: 4_998_000 } as const;
    expect(commissionOf(paid, '2026-12-10').eligibility).toBe('SETTLED');
    const cancelled = { ...due, status: 'CANCELLED' } as const;
    expect(commissionOf(cancelled, '2026-12-10').eligibility).toBe('CANCELLED');
  });

  it('reports the replacement period end and never lets it block', () => {
    const guarded = { ...due, replacementDays: 90 };
    const result = commissionOf(guarded, '2026-12-03');
    expect(result.replacementEndsOn).toBe('2027-02-01');
    expect(result.eligibility).toBe('ELIGIBLE');
    expect(commissionOf(due, '2026-12-03').replacementEndsOn).toBeNull();
  });
});

describe('eligibilityWhere', () => {
  it('splits the DUE payouts at the due day', () => {
    const day = new Date('2026-12-03T00:00:00.000Z');
    expect(eligibilityWhere('ELIGIBLE', '2026-12-03')).toEqual({
      status: 'DUE',
      dueOn: { lte: day },
    });
    expect(eligibilityWhere('NOT_YET_DUE', '2026-12-03')).toEqual({
      status: 'DUE',
      dueOn: { gt: day },
    });
    expect(eligibilityWhere('SETTLED', '2026-12-03')).toEqual({
      status: 'PAID',
    });
    expect(eligibilityWhere('CANCELLED', '2026-12-03')).toEqual({
      status: 'CANCELLED',
    });
  });
});
