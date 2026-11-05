import {
  approvalOf,
  approvalWhere,
  commissionOf,
  eligibilityWhere,
} from './commission-engine.js';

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

describe('approvalOf', () => {
  const open = {
    status: 'DUE',
    dueOn: '2026-12-03',
    approved: false,
    held: false,
  } as const;

  it('is pending before the due day and eligible from it', () => {
    expect(approvalOf(open, '2026-12-02')).toBe('PENDING');
    expect(approvalOf(open, '2026-12-03')).toBe('ELIGIBLE');
  });

  it('is approved once approved, held once held', () => {
    expect(approvalOf({ ...open, approved: true }, '2026-12-03')).toBe(
      'APPROVED',
    );
    expect(approvalOf({ ...open, held: true }, '2026-12-03')).toBe('HELD');
    expect(approvalOf({ ...open, held: true }, '2026-11-01')).toBe('HELD');
  });

  it('is paid or cancelled by status whatever else is set', () => {
    expect(
      approvalOf({ ...open, status: 'PAID', approved: true }, '2026-12-03'),
    ).toBe('PAID');
    expect(
      approvalOf({ ...open, status: 'CANCELLED', held: true }, '2026-12-03'),
    ).toBe('CANCELLED');
  });
});

describe('approvalWhere', () => {
  const day = new Date('2026-12-03T00:00:00.000Z');

  it('splits the open DUE payouts at the due day', () => {
    expect(approvalWhere('PENDING', '2026-12-03')).toEqual({
      status: 'DUE',
      approvedAt: null,
      heldAt: null,
      dueOn: { gt: day },
    });
    expect(approvalWhere('ELIGIBLE', '2026-12-03')).toEqual({
      status: 'DUE',
      approvedAt: null,
      heldAt: null,
      dueOn: { lte: day },
    });
  });

  it('matches approved, held, paid and cancelled', () => {
    expect(approvalWhere('APPROVED', '2026-12-03')).toEqual({
      status: 'DUE',
      approvedAt: { not: null },
    });
    expect(approvalWhere('HELD', '2026-12-03')).toEqual({
      status: 'DUE',
      heldAt: { not: null },
    });
    expect(approvalWhere('PAID', '2026-12-03')).toEqual({ status: 'PAID' });
    expect(approvalWhere('CANCELLED', '2026-12-03')).toEqual({
      status: 'CANCELLED',
    });
  });
});
