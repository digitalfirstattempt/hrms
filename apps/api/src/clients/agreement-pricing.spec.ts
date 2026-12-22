import { describe, expect, it, vi } from 'vitest';
import { agreementPricingFor } from './agreement-pricing.js';

const CLIENT = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const row = (over: Record<string, unknown> = {}) => ({
  id: 'ag-1',
  effectiveOn: new Date('2026-03-15T00:00:00.000Z'),
  commercialModel: 'FIXED',
  feePaise: 500000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  ...over,
});
function dbWith(found: unknown) {
  const findFirst = vi.fn().mockResolvedValue(found);
  return { db: { clientAgreement: { findFirst } } as never, findFirst };
}

describe('agreementPricingFor', () => {
  it('filters live, ACTIVE, priced agreements that overlap the month, newest first', async () => {
    const { db, findFirst } = dbWith(row());
    await agreementPricingFor(db, CLIENT, 'PERMANENT' as never, '2026-02-01');
    const args = findFirst.mock.calls[0][0];
    expect(args.where).toEqual({
      clientId: CLIENT,
      serviceType: 'PERMANENT',
      status: 'ACTIVE',
      archivedAt: null,
      commercialModel: { not: null },
      NOT: { commercialModel: 'FLAT', feePaise: null },
      effectiveOn: { lte: new Date('2026-02-28T00:00:00.000Z') },
      OR: [
        { expiresOn: null },
        { expiresOn: { gte: new Date('2026-02-01T00:00:00.000Z') } },
      ],
    });
    expect(args.orderBy).toEqual([
      { effectiveOn: 'desc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('uses the last day of a leap-year February and a 31-day month', async () => {
    const leap = dbWith(null);
    await agreementPricingFor(
      leap.db,
      CLIENT,
      'PERMANENT' as never,
      '2028-02-01',
    );
    expect(leap.findFirst.mock.calls[0][0].where.effectiveOn).toEqual({
      lte: new Date('2028-02-29T00:00:00.000Z'),
    });
    const long = dbWith(null);
    await agreementPricingFor(
      long.db,
      CLIENT,
      'PERMANENT' as never,
      '2026-12-01',
    );
    expect(long.findFirst.mock.calls[0][0].where.effectiveOn).toEqual({
      lte: new Date('2026-12-31T00:00:00.000Z'),
    });
  });

  it('returns null when no agreement covers the month', async () => {
    const { db } = dbWith(null);
    expect(
      await agreementPricingFor(db, CLIENT, 'PERMANENT' as never, '2026-02-01'),
    ).toBeNull();
  });

  it('returns null when the row has no commercial model', async () => {
    const { db } = dbWith(row({ commercialModel: null }));
    expect(
      await agreementPricingFor(db, CLIENT, 'PERMANENT' as never, '2026-02-01'),
    ).toBeNull();
  });

  it('maps the row to terms with empty slabs and milestones', async () => {
    const { db } = dbWith(
      row({
        commercialModel: 'PERCENT',
        feePaise: null,
        feeBasisPoints: 833,
        minFeePaise: 100000,
        feeBase: 'CTC',
      }),
    );
    expect(
      await agreementPricingFor(db, CLIENT, 'PERMANENT' as never, '2026-03-01'),
    ).toEqual({
      agreementId: 'ag-1',
      effectiveOn: '2026-03-15',
      terms: {
        model: 'PERCENT',
        feePaise: null,
        feeBasisPoints: 833,
        minFeePaise: 100000,
        feeBase: 'CTC',
        slabs: [],
        milestones: [],
      },
    });
  });
});
