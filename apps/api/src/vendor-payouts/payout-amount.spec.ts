import { payoutAmountPaise, payoutDueOn } from './payout-amount.js';

const percent = (basisPoints: number) =>
  ({ kind: 'PERCENT_OF_CTC', basisPoints, flatPaise: null }) as const;

describe('payoutAmountPaise', () => {
  it('works out a percent of the CTC in paise (8.33% of Rs 6,00,000)', () => {
    // 60,000,000 paise x 833 / 10,000 = 4,998,000 paise = Rs 49,980.
    expect(payoutAmountPaise(percent(833), 60_000_000)).toBe(4_998_000);
  });

  it('rounds half up to the paisa', () => {
    // 10 x 5000 / 10000 = 5 exactly; 1 x 5000 / 10000 = 0.5 rounds up to 1.
    expect(payoutAmountPaise(percent(5000), 1)).toBe(1);
    // 3 x 1666 / 10000 = 0.4998 rounds down to 0; 3 x 1667 / 10000 = 0.5001 rounds up to 1.
    expect(payoutAmountPaise(percent(1666), 3)).toBe(0);
    expect(payoutAmountPaise(percent(1667), 3)).toBe(1);
    // 12,345 x 833 / 10,000 = 1028.3385 rounds to 1028; 12,346 x 833 / 10,000 = 1028.4218 stays 1028.
    expect(payoutAmountPaise(percent(833), 12_345)).toBe(1028);
    // 10,001 x 5 / 10,000 = 5.0005 rounds to 5; 9,999 x 5 / 10,000 = 4.9995 rounds to 5.
    expect(payoutAmountPaise(percent(5), 10_001)).toBe(5);
    expect(payoutAmountPaise(percent(5), 9_999)).toBe(5);
  });

  it('pays the whole CTC at 100% and stays exact at the largest CTC', () => {
    expect(payoutAmountPaise(percent(10_000), 2_147_483_647)).toBe(
      2_147_483_647,
    );
    expect(payoutAmountPaise(percent(833), 2_147_483_647)).toBe(
      Math.round((2_147_483_647 * 833) / 10_000),
    );
  });

  it('is the flat amount, whatever the CTC', () => {
    const flat = {
      kind: 'FLAT',
      basisPoints: null,
      flatPaise: 5_000_000,
    } as const;
    expect(payoutAmountPaise(flat, null)).toBe(5_000_000);
    expect(payoutAmountPaise(flat, 99)).toBe(5_000_000);
  });

  it('cannot work out a percent payout without the CTC', () => {
    expect(payoutAmountPaise(percent(833), null)).toBeNull();
  });
});

describe('payoutDueOn', () => {
  it('adds the payout days to the joining date', () => {
    expect(payoutDueOn('2026-11-03', 30)).toBe('2026-12-03');
    expect(payoutDueOn('2026-11-03', 0)).toBe('2026-11-03');
  });

  it('crosses a month and a year end', () => {
    expect(payoutDueOn('2026-12-15', 30)).toBe('2027-01-14');
    expect(payoutDueOn('2028-02-01', 28)).toBe('2028-02-29');
  });
});
