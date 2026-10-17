import {
  computeDeductions,
  deductionAmount,
  type DeductionRule,
} from './deductions.js';

const percent = (
  value: number,
  capPaise: number | null = null,
): DeductionRule => ({
  kind: 'PERCENT_OF_GROSS',
  value,
  capPaise,
});
const flat = (value: number): DeductionRule => ({
  kind: 'FLAT_PAISE',
  value,
  capPaise: null,
});

describe('deductionAmount', () => {
  it('takes a percentage of gross in basis points', () => {
    // 12% of 35,000.00
    expect(deductionAmount(percent(1200), 3_500_000)).toBe(420_000);
    expect(deductionAmount(percent(10_000), 3_500_000)).toBe(3_500_000);
  });

  it('rounds half up to a whole paisa, in one place', () => {
    expect(deductionAmount(percent(5000), 1)).toBe(1); // 0.5 -> 1
    expect(deductionAmount(percent(5000), 3)).toBe(2); // 1.5 -> 2
    expect(deductionAmount(percent(4999), 1)).toBe(0); // 0.4999 -> 0
    expect(deductionAmount(percent(175), 200)).toBe(4); // 3.5 -> 4
    expect(deductionAmount(percent(175), 123_457)).toBe(2_160); // 2160.4975 -> 2160
  });

  it('is exact on large gross pay (no float error)', () => {
    // 2,147,483,647 paise x 9,999 bp / 10,000 = 2,147,268,898.6... -> 2,147,268,899
    expect(deductionAmount(percent(9_999), 2_147_483_647)).toBe(2_147_268_899);
  });

  it('uses a flat amount as it is, whatever the gross', () => {
    expect(deductionAmount(flat(20_000), 1_000_000)).toBe(20_000);
    expect(deductionAmount(flat(20_000), 5)).toBe(20_000);
  });

  it('holds a percentage to its cap, and leaves one under the cap alone', () => {
    expect(deductionAmount(percent(1200, 180_000), 5_000_000)).toBe(180_000);
    expect(deductionAmount(percent(1200, 180_000), 1_000_000)).toBe(120_000);
    expect(deductionAmount(percent(1200, 120_000), 1_000_000)).toBe(120_000);
  });
});

describe('computeDeductions', () => {
  it('has no lines and no total with no components', () => {
    expect(computeDeductions([], 1_000_000)).toEqual({
      lines: [],
      totalPaise: 0,
      exceedsGross: false,
    });
  });

  it('keeps the order given and totals the amounts', () => {
    const pf = { ...percent(1200), id: 'pf' };
    const pt = { ...flat(20_000), id: 'pt' };
    const result = computeDeductions([pf, pt], 1_000_000);
    expect(result.lines.map((l) => [l.component.id, l.amountPaise])).toEqual([
      ['pf', 120_000],
      ['pt', 20_000],
    ]);
    expect(result.totalPaise).toBe(140_000);
    expect(result.exceedsGross).toBe(false);
  });

  it('drops a component that comes to nothing', () => {
    const tiny = { ...percent(1), id: 'tiny' }; // 0.01% of 100 paise = 0.01 paise
    const result = computeDeductions([tiny], 100);
    expect(result.lines).toEqual([]);
    expect(result.totalPaise).toBe(0);
  });

  it('flags deductions above gross, but not equal to it', () => {
    expect(computeDeductions([flat(1_000_001)], 1_000_000).exceedsGross).toBe(
      true,
    );
    expect(computeDeductions([flat(1_000_000)], 1_000_000).exceedsGross).toBe(
      false,
    );
    expect(
      computeDeductions([percent(6_000), percent(5_000)], 1_000_000)
        .exceedsGross,
    ).toBe(true);
  });
});
