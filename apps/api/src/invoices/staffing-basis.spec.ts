import type { Prisma } from '../generated/prisma/client.js';
import { toStaffingBasis } from './staffing-basis.js';

type Over = Record<string, Prisma.JsonValue | undefined>;

const stored = (over: Over = {}): Prisma.JsonObject => {
  const base: Over = {
    month: '2026-10',
    model: 'PER_HEAD',
    ratePaise: 200_000,
    rateBasisPoints: null,
    feeBase: null,
    effectiveFrom: '2026-04-01',
    headcount: 5,
    excludedHeadcount: 1,
    grossPaise: 1_000_000,
    employerContributionsPaise: 100_000,
    basePaise: 900_000,
    serviceFeePaise: 50_000,
    passThroughPaise: 10_000,
    adjustmentsPaise: -5_000,
    ...over,
  };
  const out: Prisma.JsonObject = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined) out[k] = v;
  return out;
};

describe('toStaffingBasis', () => {
  it.each<Prisma.JsonValue>([null, 'text', 5, [1, 2]])(
    'reads %j as no basis',
    (value) => {
      expect(toStaffingBasis(value)).toBeNull();
    },
  );

  it('reads a full basis and defaults what older invoices lack', () => {
    const basis = toStaffingBasis(stored());
    expect(basis).toMatchObject({
      month: '2026-10',
      model: 'PER_HEAD',
      ratePaise: 200_000,
      rateBasisPoints: null,
      headcount: 5,
      adjustmentsPaise: -5_000,
      extrasCostPaise: 0,
      extrasMarkupPaise: 0,
      quarterTrueUpPaise: 0,
      minimum: null,
    });
    expect(basis).not.toHaveProperty('rateParts');
  });

  it('keeps extras, quarter true-up and the minimum block when present', () => {
    const basis = toStaffingBasis(
      stored({
        extrasCostPaise: 700,
        extrasMarkupPaise: 70,
        quarterTrueUpPaise: 1_200,
        feeBase: 'GROSS_PAY',
        minimum: {
          minMonthlyPaise: 100_000,
          minHeadcount: null,
          commitmentHeads: 4,
          commitmentPaise: 800_000,
          topUpPaise: 25_000,
          exception: null,
        },
      }),
    );
    expect(basis).toMatchObject({
      extrasCostPaise: 700,
      extrasMarkupPaise: 70,
      quarterTrueUpPaise: 1_200,
      feeBase: 'GROSS_PAY',
      minimum: {
        minMonthlyPaise: 100_000,
        minHeadcount: null,
        commitmentHeads: 4,
        commitmentPaise: 800_000,
        topUpPaise: 25_000,
        exception: null,
      },
    });
  });

  it('reads a null minimum block as none', () => {
    expect(toStaffingBasis(stored({ minimum: null }))?.minimum).toBeNull();
  });

  it('reads the rate parts of a split month', () => {
    const basis = toStaffingBasis(
      stored({
        rateParts: [
          { from: '2026-10-01', days: 10, revisionId: null },
          { from: '2026-10-11', days: 21, revisionId: 'rev-1' },
        ],
      }),
    );
    expect(basis?.rateParts).toEqual([
      { from: '2026-10-01', days: 10, revisionId: null },
      { from: '2026-10-11', days: 21, revisionId: 'rev-1' },
    ]);
  });

  it.each<[string, Prisma.JsonValue]>([
    ['not a list', 'x'],
    ['an entry that is not an object', [1]],
    ['an entry that is a list', [[1]]],
    ['a bad from', [{ from: 3, days: 1, revisionId: null }]],
    ['a bad days', [{ from: 'a', days: '1', revisionId: null }]],
    ['a bad revisionId', [{ from: 'a', days: 1, revisionId: 7 }]],
  ])('drops rate parts that are %s', (_name, parts) => {
    const basis = toStaffingBasis(stored({ rateParts: parts }));
    expect(basis).not.toBeNull();
    expect(basis).not.toHaveProperty('rateParts');
  });

  it.each<[string, Over]>([
    ['month is not text', { month: 5 }],
    ['model is unknown', { model: 'NOPE' }],
    ['feeBase is unknown', { feeBase: 'NOPE' }],
    ['feeBase is absent', { feeBase: undefined }],
    ['effectiveFrom is a number', { effectiveFrom: 4 }],
    ['effectiveFrom is absent', { effectiveFrom: undefined }],
    ['ratePaise is text', { ratePaise: 'x' }],
    ['rateBasisPoints is text', { rateBasisPoints: 'x' }],
    ['a figure is missing', { headcount: undefined }],
    ['a figure is text', { grossPaise: '1' }],
  ])('is null when %s', (_name, over) => {
    expect(toStaffingBasis(stored(over))).toBeNull();
  });

  const minimum = (over: Over): Prisma.JsonObject => {
    const base: Over = {
      minMonthlyPaise: null,
      minHeadcount: null,
      commitmentHeads: 1,
      commitmentPaise: 1,
      topUpPaise: 1,
      exception: null,
      ...over,
    };
    const out: Prisma.JsonObject = {};
    for (const [k, v] of Object.entries(base)) if (v !== undefined) out[k] = v;
    return out;
  };

  it.each<[string, Prisma.JsonValue]>([
    ['not an object', 5],
    ['a list', []],
    ['minMonthlyPaise bad', minimum({ minMonthlyPaise: 'x' })],
    ['minHeadcount bad', minimum({ minHeadcount: 'x' })],
    ['commitmentPaise missing', minimum({ commitmentPaise: undefined })],
    ['topUpPaise missing', minimum({ topUpPaise: undefined })],
    ['commitmentHeads missing', minimum({ commitmentHeads: undefined })],
    ['exception unknown', minimum({ exception: 'NOPE' })],
  ])('is null when the minimum block is malformed (%s)', (_name, block) => {
    expect(toStaffingBasis(stored({ minimum: block }))).toBeNull();
  });
});
