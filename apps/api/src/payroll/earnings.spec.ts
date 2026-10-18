import { computeEarnings } from './earnings.js';

const flat = (id: string, value: number) => ({
  id,
  kind: 'FLAT_PAISE' as const,
  value,
  capPaise: null,
});
const percent = (
  id: string,
  value: number,
  capPaise: number | null = null,
) => ({
  id,
  kind: 'PERCENT_OF_GROSS' as const,
  value,
  capPaise,
});

describe('computeEarnings', () => {
  it('is empty with no components', () => {
    expect(computeEarnings([], 1_000_000)).toEqual({
      lines: [],
      totalPaise: 0,
    });
  });

  it('adds a flat amount and a percentage of gross, in order', () => {
    const result = computeEarnings(
      [flat('a', 160_000), percent('b', 250)],
      1_000_000,
    );
    expect(result.lines.map((l) => l.amountPaise)).toEqual([160_000, 25_000]);
    expect(result.totalPaise).toBe(185_000);
  });

  it('rounds a percentage half-up to the paisa', () => {
    // 0.5% of 1,010 paise is 5.05 -> 5, of 1,030 is 5.15 -> 5, of 1,100 is 5.5 -> 6.
    expect(computeEarnings([percent('p', 50)], 1_010).totalPaise).toBe(5);
    expect(computeEarnings([percent('p', 50)], 1_030).totalPaise).toBe(5);
    expect(computeEarnings([percent('p', 50)], 1_100).totalPaise).toBe(6);
  });

  it('holds a percentage to its monthly cap, never a flat amount', () => {
    const result = computeEarnings(
      [percent('p', 1000, 50_000), flat('f', 80_000)],
      1_000_000,
    );
    expect(result.lines.map((l) => l.amountPaise)).toEqual([50_000, 80_000]);
  });

  it('writes no line for a component that comes to nothing', () => {
    // 0.01% of 4,000 paise is 0.4 -> 0.
    const result = computeEarnings([percent('p', 1)], 4_000);
    expect(result).toEqual({ lines: [], totalPaise: 0 });
  });
});
