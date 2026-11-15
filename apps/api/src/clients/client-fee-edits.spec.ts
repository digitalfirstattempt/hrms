import { feeEditOf } from './client-fee-edits.js';

describe('feeEditOf', () => {
  const base = {
    sourcingFeePaise: 500000,
    feeCtcBasis: 'MONTHLY_CTC' as const,
  };

  it('is null when nothing changed', () => {
    expect(feeEditOf(base, { ...base })).toBeNull();
  });

  it('keeps before and after of both columns when the sourcing fee changes', () => {
    expect(feeEditOf(base, { ...base, sourcingFeePaise: 750000 })).toEqual({
      fromSourcingFeePaise: 500000,
      toSourcingFeePaise: 750000,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'MONTHLY_CTC',
    });
  });

  it('records a basis change and a cleared fee (null)', () => {
    expect(
      feeEditOf(base, { sourcingFeePaise: null, feeCtcBasis: 'TAKE_HOME' }),
    ).toEqual({
      fromSourcingFeePaise: 500000,
      toSourcingFeePaise: null,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'TAKE_HOME',
    });
  });

  it('treats a first value (null before) as a change', () => {
    expect(
      feeEditOf(
        { sourcingFeePaise: null, feeCtcBasis: null },
        { sourcingFeePaise: 100, feeCtcBasis: null },
      ),
    ).not.toBeNull();
  });
});
