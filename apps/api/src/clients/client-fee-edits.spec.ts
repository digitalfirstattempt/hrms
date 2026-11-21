import { feeEditOf } from './client-fee-edits.js';

describe('feeEditOf', () => {
  const base = {
    sourcingFeePaise: 500000 as number | null,
    sourcingFeeBasisPoints: null as number | null,
    feeCtcBasis: 'MONTHLY_CTC' as const,
    sourcingFeeCtcBasis: null as
      'ANNUAL_CTC' | 'MONTHLY_CTC' | 'TAKE_HOME' | null,
  };

  it('is null when nothing changed', () => {
    expect(feeEditOf(base, { ...base })).toBeNull();
  });

  it('keeps before and after of both columns when the sourcing fee changes', () => {
    expect(feeEditOf(base, { ...base, sourcingFeePaise: 750000 })).toEqual({
      fromSourcingFeePaise: 500000,
      toSourcingFeePaise: 750000,
      fromSourcingFeeBasisPoints: null,
      toSourcingFeeBasisPoints: null,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'MONTHLY_CTC',
      fromSourcingFeeCtcBasis: null,
      toSourcingFeeCtcBasis: null,
    });
  });

  it('records a basis change and a cleared fee (null)', () => {
    expect(
      feeEditOf(base, {
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: null,
        feeCtcBasis: 'TAKE_HOME',
        sourcingFeeCtcBasis: null,
      }),
    ).toEqual({
      fromSourcingFeePaise: 500000,
      toSourcingFeePaise: null,
      fromSourcingFeeBasisPoints: null,
      toSourcingFeeBasisPoints: null,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'TAKE_HOME',
      fromSourcingFeeCtcBasis: null,
      toSourcingFeeCtcBasis: null,
    });
  });

  it('treats a first value (null before) as a change', () => {
    expect(
      feeEditOf(
        {
          sourcingFeePaise: null,
          sourcingFeeBasisPoints: null,
          feeCtcBasis: null,
          sourcingFeeCtcBasis: null,
        },
        {
          sourcingFeePaise: 100,
          sourcingFeeBasisPoints: null,
          feeCtcBasis: null,
          sourcingFeeCtcBasis: null,
        },
      ),
    ).not.toBeNull();
  });

  it('records a switch from a flat to a percent sourcing fee (T-2053)', () => {
    expect(
      feeEditOf(base, {
        ...base,
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: 833,
      }),
    ).toMatchObject({
      fromSourcingFeePaise: 500000,
      toSourcingFeePaise: null,
      fromSourcingFeeBasisPoints: null,
      toSourcingFeeBasisPoints: 833,
    });
  });

  it('records a basis-only change, and a percent with its basis together (T-2306)', () => {
    const percent = {
      ...base,
      sourcingFeePaise: null,
      sourcingFeeBasisPoints: 500,
    };
    expect(
      feeEditOf(percent, { ...percent, feeCtcBasis: 'TAKE_HOME' }),
    ).toMatchObject({
      fromSourcingFeeBasisPoints: 500,
      toSourcingFeeBasisPoints: 500,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'TAKE_HOME',
    });
    expect(
      feeEditOf(percent, {
        ...percent,
        sourcingFeeBasisPoints: 800,
        feeCtcBasis: null,
      }),
    ).toMatchObject({
      fromSourcingFeeBasisPoints: 500,
      toSourcingFeeBasisPoints: 800,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: null,
    });
  });

  it('records a sourcing basis change with before and after, apart from the fee basis (T-2312)', () => {
    const percent = {
      ...base,
      sourcingFeePaise: null,
      sourcingFeeBasisPoints: 500,
    };
    expect(
      feeEditOf(percent, { ...percent, sourcingFeeCtcBasis: 'TAKE_HOME' }),
    ).toEqual({
      fromSourcingFeePaise: null,
      toSourcingFeePaise: null,
      fromSourcingFeeBasisPoints: 500,
      toSourcingFeeBasisPoints: 500,
      fromFeeCtcBasis: 'MONTHLY_CTC',
      toFeeCtcBasis: 'MONTHLY_CTC',
      fromSourcingFeeCtcBasis: null,
      toSourcingFeeCtcBasis: 'TAKE_HOME',
    });
  });
});
