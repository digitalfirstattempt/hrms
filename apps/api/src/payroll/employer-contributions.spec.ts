import {
  agencyCostPaise,
  computeEmployerContributions,
} from './employer-contributions.js';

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

describe('computeEmployerContributions', () => {
  it('is empty with no components', () => {
    expect(computeEmployerContributions([], 1_000_000)).toEqual({
      lines: [],
      totalPaise: 0,
    });
  });

  it('works out a percentage of gross and a flat amount, in order', () => {
    const result = computeEmployerContributions(
      [percent('pf', 1200), flat('fee', 5_000)],
      5_000_000,
    );
    expect(result.lines.map((l) => [l.component.id, l.amountPaise])).toEqual([
      ['pf', 600_000],
      ['fee', 5_000],
    ]);
    expect(result.totalPaise).toBe(605_000);
  });

  it('holds a percentage to its monthly cap', () => {
    const result = computeEmployerContributions(
      [percent('pf', 1200, 180_000)],
      5_000_000,
    );
    expect(result.totalPaise).toBe(180_000);
  });

  it('rounds half up to the paisa and writes no line for 0', () => {
    expect(
      computeEmployerContributions([percent('a', 1)], 5_050).lines[0]
        .amountPaise,
    ).toBe(1);
    expect(computeEmployerContributions([percent('a', 1)], 40).lines).toEqual(
      [],
    );
  });
});

describe('agencyCostPaise', () => {
  it('is gross plus earnings plus employer contributions', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 605_000,
      }),
    ).toBe(5_705_000);
  });

  it('takes off the pay not paid for unpaid leave (D-084)', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 200_000,
        employerContributionsPaise: 605_000,
      }),
    ).toBe(5_505_000);
  });

  it('is gross alone when nothing else applies', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
      }),
    ).toBe(5_000_000);
  });
});
