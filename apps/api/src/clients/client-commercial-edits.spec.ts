import { describe, expect, it } from 'vitest';
import { commercialEditRows } from './client-commercial-edits.js';

describe('commercialEditRows (T-1914)', () => {
  it('lists only the fields that ended different, as text', () => {
    const rows = commercialEditRows(
      {
        feePaise: 100,
        creditDays: null,
        billingDays: 30,
        serviceType: 'RECRUITMENT',
      },
      {
        feePaise: 150,
        creditDays: 15,
        billingDays: 30,
        serviceType: 'RECRUITMENT',
      },
    );
    expect(rows).toEqual([
      { field: 'feePaise', fromValue: '100', toValue: '150' },
      { field: 'creditDays', fromValue: null, toValue: '15' },
    ]);
  });

  it('writes nothing when nothing changed and prefixes an agreement field', () => {
    expect(commercialEditRows({ feePaise: 1 }, { feePaise: 1 })).toEqual([]);
    expect(
      commercialEditRows(
        { feePaise: 1 },
        { feePaise: 2 },
        ['feePaise'],
        'agreement.',
      ),
    ).toEqual([{ field: 'agreement.feePaise', fromValue: '1', toValue: '2' }]);
  });

  it('records a changed drop payout rule (T-2367)', () => {
    expect(
      commercialEditRows(
        { dropPayoutRule: 'PRO_RATA', billingDays: 30 },
        { dropPayoutRule: 'ZERO', billingDays: 30 },
      ),
    ).toEqual([
      { field: 'dropPayoutRule', fromValue: 'PRO_RATA', toValue: 'ZERO' },
    ]);
    expect(
      commercialEditRows(
        { dropPayoutRule: 'FULL' },
        { dropPayoutRule: 'FULL' },
      ),
    ).toEqual([]);
  });
});
