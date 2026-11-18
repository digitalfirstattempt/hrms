import { siteRateInMonth } from './site-rates.js';

describe('siteRateInMonth (T-2111, D-2381)', () => {
  const none = { ratePaise: null, rateBasisPoints: null };

  it('applies an undated rate to every month', () => {
    expect(
      siteRateInMonth(
        { ratePaise: 300_000, rateBasisPoints: null, rateFrom: null },
        [],
        '2020-01-01',
      ),
    ).toEqual({ ratePaise: 300_000, rateBasisPoints: null });
  });

  it('applies the current rate from its month and the contract price before, with no earlier rate', () => {
    const current = {
      ratePaise: 300_000,
      rateBasisPoints: null,
      rateFrom: '2026-09-01',
    };
    expect(siteRateInMonth(current, [], '2026-08-01')).toBeNull();
    expect(siteRateInMonth(current, [], '2026-09-01')?.ratePaise).toBe(300_000);
    expect(siteRateInMonth(current, [], '2027-01-01')?.ratePaise).toBe(300_000);
  });

  it('reads the earlier rate in force in the month, whatever the order given', () => {
    const current = {
      ratePaise: 400_000,
      rateBasisPoints: null,
      rateFrom: '2026-10-01',
    };
    const earlier = [
      { fromMonth: '2026-08-01', ratePaise: 350_000, rateBasisPoints: null },
      { fromMonth: null, ratePaise: 300_000, rateBasisPoints: null },
    ];
    expect(siteRateInMonth(current, earlier, '2026-07-01')?.ratePaise).toBe(
      300_000,
    );
    expect(siteRateInMonth(current, earlier, '2026-09-01')?.ratePaise).toBe(
      350_000,
    );
    expect(siteRateInMonth(current, earlier, '2026-10-01')?.ratePaise).toBe(
      400_000,
    );
  });

  it('treats a stretch with no rate as the contract price', () => {
    expect(
      siteRateInMonth(
        { ...none, rateFrom: '2026-10-01' },
        [{ fromMonth: null, ratePaise: 300_000, rateBasisPoints: null }],
        '2026-11-01',
      ),
    ).toBeNull();
  });
});
