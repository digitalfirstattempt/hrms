import type { Prisma } from '../generated/prisma/client.js';
import { toStaffingBasis } from './staffing-basis.js';

/** The stored `invoices.staffingBasis` read back: the shape is checked, and an old basis reads with defaults. */

const FULL = {
  month: '2026-10',
  model: 'PER_HEAD',
  ratePaise: 150000,
  rateBasisPoints: null,
  feeBase: null,
  effectiveFrom: '2026-04-01',
  headcount: 4,
  excludedHeadcount: 1,
  grossPaise: 100000,
  employerContributionsPaise: 12000,
  basePaise: 112000,
  serviceFeePaise: 600000,
  passThroughPaise: 112000,
  adjustmentsPaise: -500,
  extrasCostPaise: 700,
  extrasMarkupPaise: 70,
  quarterTrueUpPaise: 300,
  minimum: null,
};

const MINIMUM = {
  minMonthlyPaise: 500000,
  minHeadcount: null,
  commitmentHeads: 5,
  commitmentPaise: 3000,
  topUpPaise: 50,
  retainerPaise: 9000,
  exception: null,
};

function read(over: Record<string, unknown>, drop: string[] = []) {
  const value: Record<string, unknown> = { ...FULL, ...over };
  for (const key of drop) delete value[key];
  return toStaffingBasis(value as Prisma.JsonValue);
}

describe('toStaffingBasis: what is not a basis', () => {
  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'x'],
    ['a number', 5],
    ['a boolean', true],
  ])('reads %s as null', (_n, value) => {
    expect(toStaffingBasis(value as Prisma.JsonValue)).toBeNull();
  });
});

describe('toStaffingBasis: a complete basis', () => {
  it('reads back exactly what was written', () => {
    expect(read({})).toEqual(FULL);
  });

  it('keeps the nullable fields as null', () => {
    const basis = read({
      ratePaise: null,
      rateBasisPoints: 1250,
      feeBase: null,
      effectiveFrom: null,
    });
    expect(basis).toMatchObject({
      ratePaise: null,
      rateBasisPoints: 1250,
      feeBase: null,
      effectiveFrom: null,
    });
  });

  it('accepts every known fee base and model', () => {
    expect(read({ feeBase: 'GROSS_PAY' })?.feeBase).toBe('GROSS_PAY');
    expect(read({ feeBase: 'EMPLOYER_COST' })?.feeBase).toBe('EMPLOYER_COST');
    expect(read({ model: 'COST_PLUS' })?.model).toBe('COST_PLUS');
  });
});

describe('toStaffingBasis: an old basis reads with defaults', () => {
  it('reads a basis without the T-906, T-907 and minimum fields as zeros and no minimum', () => {
    const basis = read({}, [
      'extrasCostPaise',
      'extrasMarkupPaise',
      'quarterTrueUpPaise',
      'minimum',
    ]);
    expect(basis).toMatchObject({
      extrasCostPaise: 0,
      extrasMarkupPaise: 0,
      quarterTrueUpPaise: 0,
      minimum: null,
    });
  });

  it('reads a minimum block without the T-1907 retainer as a zero retainer', () => {
    const { retainerPaise: _drop, ...old } = MINIMUM;
    expect(read({ minimum: old })?.minimum).toEqual({
      ...old,
      retainerPaise: 0,
    });
  });

  it('keeps a full minimum block, with its exception kind', () => {
    expect(
      read({ minimum: { ...MINIMUM, exception: 'WAIVED' } })?.minimum,
    ).toEqual({
      ...MINIMUM,
      exception: 'WAIVED',
    });
    expect(read({ minimum: MINIMUM })?.minimum?.retainerPaise).toBe(9000);
  });

  it('takes a null minimum as none', () => {
    expect(read({ minimum: null })?.minimum).toBeNull();
  });

  it('reads a wrong-typed optional number as zero rather than failing', () => {
    expect(
      read({ extrasCostPaise: '700', quarterTrueUpPaise: null }),
    ).toMatchObject({ extrasCostPaise: 0, quarterTrueUpPaise: 0 });
  });
});

describe('toStaffingBasis: a missing or wrong-typed required field is unreadable', () => {
  it.each([
    ['month is not a string', { month: 202610 }, []],
    ['month is absent', {}, ['month']],
    ['the model is unknown', { model: 'MYSTERY' }, []],
    ['the model is absent', {}, ['model']],
    ['the fee base is unknown', { feeBase: 'BOGUS' }, []],
    ['the fee base is absent', {}, ['feeBase']],
    ['effectiveFrom is absent', {}, ['effectiveFrom']],
    ['effectiveFrom is a number', { effectiveFrom: 20260401 }, []],
    ['ratePaise is absent', {}, ['ratePaise']],
    ['ratePaise is a string', { ratePaise: '100' }, []],
    ['rateBasisPoints is absent', {}, ['rateBasisPoints']],
    ['headcount is a string', { headcount: '5' }, []],
    ['grossPaise is absent', {}, ['grossPaise']],
    ['passThroughPaise is null', { passThroughPaise: null }, []],
    ['adjustmentsPaise is absent', {}, ['adjustmentsPaise']],
  ])('reads null when %s', (_n, over, drop) => {
    expect(read(over, drop)).toBeNull();
  });
});

describe('toStaffingBasis: a malformed minimum block makes the whole basis unreadable', () => {
  it.each([
    ['an unknown exception kind', { ...MINIMUM, exception: 'SOMETHING' }],
    ['an absent exception (not null)', { ...MINIMUM, exception: undefined }],
    ['a string commitment', { ...MINIMUM, commitmentPaise: '3000' }],
    ['an absent top-up', { ...MINIMUM, topUpPaise: undefined }],
    ['a null commitmentHeads', { ...MINIMUM, commitmentHeads: null }],
    ['a string minMonthlyPaise', { ...MINIMUM, minMonthlyPaise: '5' }],
    ['an array', [MINIMUM]],
    ['a string', 'none'],
  ])('reads null for %s', (_n, minimum) => {
    expect(read({ minimum })).toBeNull();
  });
});

describe('toStaffingBasis: the split-month rate parts', () => {
  it('keeps well-formed parts, with a null revision id', () => {
    const rateParts = [
      { from: '2026-10-01', days: 15, revisionId: 'r1' },
      { from: '2026-10-16', days: 16, revisionId: null },
    ];
    expect(read({ rateParts })?.rateParts).toEqual(rateParts);
  });

  it('has no rateParts key on a month that was not split', () => {
    expect(read({})).not.toHaveProperty('rateParts');
  });

  // Current behaviour: a malformed list is dropped, not rejected, so the basis still reads (open question: bugsDeferred).
  it.each([
    ['a null entry', [null]],
    [
      'a string day count',
      [{ from: '2026-10-01', days: '15', revisionId: null }],
    ],
    [
      'a numeric revision id',
      [{ from: '2026-10-16', days: 16, revisionId: 42 }],
    ],
    ['an absent revision id', [{ from: '2026-10-16', days: 16 }]],
    ['an array entry', [[]]],
    ['a non-array', { from: '2026-10-01' }],
  ])('drops the list silently for %s', (_n, rateParts) => {
    const basis = read({ rateParts });
    expect(basis).not.toBeNull();
    expect(basis).not.toHaveProperty('rateParts');
  });

  it('drops the whole list when one entry is bad', () => {
    const basis = read({
      rateParts: [
        { from: '2026-10-01', days: 15, revisionId: null },
        { from: '2026-10-16', days: 'x', revisionId: null },
      ],
    });
    expect(basis).not.toHaveProperty('rateParts');
  });
});

describe('toStaffingBasis: the site rates', () => {
  it('round-trips nullable prices', () => {
    const siteRates = [
      { site: 'Pune', ratePaise: null, rateBasisPoints: 1250 },
      { site: 'Chennai', ratePaise: 150000, rateBasisPoints: null },
    ];
    expect(read({ siteRates })?.siteRates).toEqual(siteRates);
  });

  it('has no siteRates key on an invoice without them', () => {
    expect(read({})).not.toHaveProperty('siteRates');
  });

  it.each([
    [
      'a string price',
      [{ site: 'Pune', ratePaise: '100', rateBasisPoints: null }],
    ],
    ['an absent price', [{ site: 'Pune', rateBasisPoints: null }]],
    ['a numeric site', [{ site: 5, ratePaise: 1, rateBasisPoints: null }]],
    ['a null entry', [null]],
  ])('drops the list silently for %s', (_n, siteRates) => {
    const basis = read({ siteRates });
    expect(basis).not.toBeNull();
    expect(basis).not.toHaveProperty('siteRates');
  });

  it('keeps an empty list as an empty list', () => {
    expect(read({ siteRates: [] })?.siteRates).toEqual([]);
  });
});

describe('toStaffingBasis: more edges', () => {
  it.each([
    'headcount',
    'excludedHeadcount',
    'grossPaise',
    'employerContributionsPaise',
    'basePaise',
    'serviceFeePaise',
    'passThroughPaise',
    'adjustmentsPaise',
  ])('reads null when the required number %s is absent', (key) => {
    expect(read({}, [key])).toBeNull();
  });

  it('reads null when the fee base is undefined rather than null', () => {
    expect(read({ feeBase: undefined })).toBeNull();
  });

  it('reads a numeric minimum as unreadable', () => {
    expect(read({ minimum: 5 })).toBeNull();
  });

  it.each(['commitmentPaise', 'topUpPaise', 'commitmentHeads'])(
    'reads null when the minimum block has no %s',
    (key) => {
      const block: Record<string, unknown> = { ...MINIMUM };
      delete block[key];
      expect(read({ minimum: block })).toBeNull();
    },
  );

  it('accepts a minimum block with both thresholds null and keeps them null', () => {
    const minimum = read({
      minimum: { ...MINIMUM, minMonthlyPaise: null, minHeadcount: null },
    })?.minimum;
    expect(minimum).toMatchObject({
      minMonthlyPaise: null,
      minHeadcount: null,
    });
  });

  it('keeps a head-count minimum with an exception kind and no monthly minimum', () => {
    const minimum = read({
      minimum: {
        ...MINIMUM,
        minMonthlyPaise: null,
        minHeadcount: 10,
        exception: 'WAIVED',
      },
    })?.minimum;
    expect(minimum).toMatchObject({
      minMonthlyPaise: null,
      minHeadcount: 10,
      exception: 'WAIVED',
    });
  });

  it('keeps an empty rateParts list as an empty list', () => {
    expect(read({ rateParts: [] })?.rateParts).toEqual([]);
  });

  it('round-trips a fully populated basis with parts, site rates and a minimum', () => {
    const full = {
      ...FULL,
      rateParts: [
        { from: '2026-10-01', days: 15, revisionId: 'r1' },
        { from: '2026-10-16', days: 16, revisionId: null },
      ],
      siteRates: [
        { site: 'Pune', ratePaise: null, rateBasisPoints: 1250 },
        { site: 'Chennai', ratePaise: 150000, rateBasisPoints: null },
      ],
      minimum: { ...MINIMUM, exception: 'WAIVED' },
    };
    expect(toStaffingBasis(full as Prisma.JsonValue)).toEqual(full);
  });
});
