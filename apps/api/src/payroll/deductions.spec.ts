import {
  componentsFor,
  computeDeductions,
  deductionAmount,
  financialYearOf,
  heldToYearlyCap,
  type DeductionRule,
} from './deductions.js';

const percent = (
  value: number,
  capPaise: number | null = null,
): DeductionRule & { id: string } => ({
  id: 'c',
  kind: 'PERCENT_OF_GROSS',
  value,
  capPaise,
  yearlyCapPaise: null,
});
const flat = (
  value: number,
  yearlyCapPaise: number | null = null,
): DeductionRule & { id: string } => ({
  id: 'c',
  kind: 'FLAT_PAISE',
  value,
  capPaise: null,
  yearlyCapPaise,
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
      exceedsPay: false,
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
    expect(result.exceedsPay).toBe(false);
  });

  it('drops a component that comes to nothing', () => {
    const tiny = { ...percent(1), id: 'tiny' }; // 0.01% of 100 paise = 0.01 paise
    const result = computeDeductions([tiny], 100);
    expect(result.lines).toEqual([]);
    expect(result.totalPaise).toBe(0);
  });

  it('flags deductions above gross, but not equal to it', () => {
    expect(computeDeductions([flat(1_000_001)], 1_000_000).exceedsPay).toBe(
      true,
    );
    expect(computeDeductions([flat(1_000_000)], 1_000_000).exceedsPay).toBe(
      false,
    );
    expect(
      computeDeductions([percent(6_000), percent(5_000)], 1_000_000).exceedsPay,
    ).toBe(true);
  });

  it('counts earnings as pay for that test only, percentages stay of gross (D-083)', () => {
    const covered = computeDeductions(
      [flat(1_500_000)],
      1_000_000,
      new Map(),
      600_000,
    );
    expect(covered.exceedsPay).toBe(false);
    expect(
      computeDeductions([flat(1_700_000)], 1_000_000, new Map(), 600_000)
        .exceedsPay,
    ).toBe(true);
    expect(
      computeDeductions([percent(1_000)], 1_000_000, new Map(), 600_000)
        .totalPaise,
    ).toBe(100_000);
  });

  describe("a week's share (T-521, D-101)", () => {
    // Week 1 of 4: a weekly salary of 9,000.00 is a month's pay of 36,000.00.
    const WEEK_ONE = { index: 0, weeks: 4 };
    const LAST_WEEK = { index: 3, weeks: 4 };

    it("takes the week's share of each month's amount, before the yearly ceiling", () => {
      const result = computeDeductions(
        [percent(1_200), flat(20_003, 3_000)],
        3_600_000,
        new Map([['c', 1_000]]),
        0,
        WEEK_ONE,
      );
      // 12% of 36,000.00 / 4 = 1,080.00; 200.03 / 4 = 50.00, held to the 20.00 left of the year.
      expect(result.lines.map((l) => l.amountPaise)).toEqual([108_000, 2_000]);
    });

    it('gives the last week the paise the split leaves over', () => {
      expect(
        computeDeductions([flat(20_003)], 3_600_000, new Map(), 0, LAST_WEEK)
          .totalPaise,
      ).toBe(5_003);
    });

    it("tests the week's deductions against the week's pay, not the month's", () => {
      // 36,000.00 a month is 9,000.00 a week each way.
      expect(
        computeDeductions([flat(3_600_000)], 3_600_000, new Map(), 0, WEEK_ONE)
          .exceedsPay,
      ).toBe(false);
      expect(
        computeDeductions([flat(3_600_400)], 3_600_000, new Map(), 0, WEEK_ONE)
          .exceedsPay,
      ).toBe(true);
      // The week's earnings count for that test too.
      expect(
        computeDeductions(
          [flat(3_600_400)],
          3_600_000,
          new Map(),
          100,
          WEEK_ONE,
        ).exceedsPay,
      ).toBe(false);
    });
  });
});

describe('heldToYearlyCap (T-753, D-079)', () => {
  it('leaves the amount alone with no yearly ceiling', () => {
    expect(heldToYearlyCap(20_000, null, 999_999)).toBe(20_000);
  });

  it('takes the whole amount while the ceiling has room, then only what is left', () => {
    expect(heldToYearlyCap(20_000, 250_000, 0)).toBe(20_000);
    expect(heldToYearlyCap(20_000, 250_000, 240_000)).toBe(10_000);
  });

  it('takes nothing once the ceiling is reached or passed', () => {
    expect(heldToYearlyCap(20_000, 250_000, 250_000)).toBe(0);
    expect(heldToYearlyCap(20_000, 250_000, 300_000)).toBe(0);
  });

  it('applies to computeDeductions per component, and drops a line that reaches 0', () => {
    const pt = { ...flat(20_000, 250_000), id: 'pt' };
    const pf = { ...percent(1200), id: 'pf' };
    const paid = new Map([['pt', 240_000]]);
    const result = computeDeductions([pt, pf], 1_000_000, paid);
    expect(result.lines.map((l) => [l.component.id, l.amountPaise])).toEqual([
      ['pt', 10_000],
      ['pf', 120_000],
    ]);
    const full = computeDeductions(
      [pt, pf],
      1_000_000,
      new Map([['pt', 250_000]]),
    );
    expect(full.lines.map((l) => l.component.id)).toEqual(['pf']);
  });
});

describe('financialYearOf (D-079)', () => {
  it('runs 1 April to 31 March', () => {
    expect(financialYearOf('2026-04')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
    expect(financialYearOf('2027-03')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
    expect(financialYearOf('2026-12')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
    expect(financialYearOf('2027-01')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
  });
});

describe('componentsFor (T-752, D-085)', () => {
  const component = (
    id: string,
    over: Partial<Parameters<typeof componentsFor>[0][number]> = {},
  ) => ({
    ...flat(10_000),
    id,
    appliesToRoles: [] as ('MANAGER' | 'RECRUITER')[],
    appliesToEmployeeTypes: [] as ('FULL_TIME' | 'INTERN')[],
    ...over,
  });
  const recruiter = { role: 'RECRUITER', employeeType: 'FULL_TIME' } as const;
  const ids = (list: { id: string }[]) => list.map((c) => c.id);

  it('applies a component with empty lists to everyone', () => {
    expect(ids(componentsFor([component('a')], recruiter))).toEqual(['a']);
  });

  it('keeps only components whose role and employee-type lists hold the person', () => {
    const list = [
      component('mgr', { appliesToRoles: ['MANAGER'] }),
      component('rec', { appliesToRoles: ['RECRUITER'] }),
      component('intern', { appliesToEmployeeTypes: ['INTERN'] }),
      component('both', {
        appliesToRoles: ['RECRUITER'],
        appliesToEmployeeTypes: ['INTERN'],
      }),
    ];
    expect(ids(componentsFor(list, recruiter))).toEqual(['rec']);
    expect(
      ids(componentsFor(list, { role: 'RECRUITER', employeeType: 'INTERN' })),
    ).toEqual(['rec', 'intern', 'both']);
  });

  it('drops an exempt component and swaps in an override rate, keeping the yearly ceiling', () => {
    const pf = component('pf', {
      ...percent(1200, 180_000),
      id: 'pf',
      yearlyCapPaise: 500_000,
    });
    const [only] = componentsFor([pf], recruiter, [
      {
        componentId: 'pf',
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 600,
        capPaise: null,
      },
    ]);
    expect(only).toMatchObject({
      value: 600,
      capPaise: null,
      yearlyCapPaise: 500_000,
    });
    expect(
      componentsFor([pf], recruiter, [
        {
          componentId: 'pf',
          exempt: true,
          kind: null,
          value: null,
          capPaise: null,
        },
      ]),
    ).toEqual([]);
  });

  it('falls back to applicability for an override that neither exempts nor gives a rate', () => {
    const mgr = component('mgr', { appliesToRoles: ['MANAGER'] });
    const everyone = component('all');
    const blank = (componentId: string) => ({
      componentId,
      exempt: false,
      kind: null,
      value: null,
      capPaise: null,
    });
    expect(
      ids(
        componentsFor([mgr, everyone], recruiter, [blank('mgr'), blank('all')]),
      ),
    ).toEqual(['all']);
    // A rate with no value is not a rate either.
    expect(
      ids(
        componentsFor([mgr], recruiter, [
          {
            componentId: 'mgr',
            exempt: false,
            kind: 'FLAT_PAISE',
            value: null,
            capPaise: null,
          },
        ]),
      ),
    ).toEqual([]);
  });

  it('only reads an override of its own component and keeps the order of the rest', () => {
    const list = [component('a'), component('b'), component('c')];
    expect(
      ids(
        componentsFor(list, recruiter, [
          {
            componentId: 'b',
            exempt: true,
            kind: null,
            value: null,
            capPaise: null,
          },
          {
            componentId: 'zzz',
            exempt: true,
            kind: null,
            value: null,
            capPaise: null,
          },
        ]),
      ),
    ).toEqual(['a', 'c']);
  });

  it('lets an override beat applicability', () => {
    const mgr = component('mgr', { appliesToRoles: ['MANAGER'] });
    expect(
      ids(
        componentsFor([mgr], recruiter, [
          {
            componentId: 'mgr',
            exempt: false,
            kind: 'FLAT_PAISE',
            value: 1,
            capPaise: null,
          },
        ]),
      ),
    ).toEqual(['mgr']);
  });

  describe('department scope (T-2337, D-22337)', () => {
    const sales = { ...recruiter, department: ' Sales ' };

    it('applies a component with no departments to everyone, whatever their department', () => {
      const list = [component('a')];
      expect(ids(componentsFor(list, recruiter))).toEqual(['a']);
      expect(ids(componentsFor(list, sales))).toEqual(['a']);
    });

    it('matches the person department by key, without case or extra spaces', () => {
      const list = [component('s', { appliesToDepartments: ['sales'] })];
      expect(ids(componentsFor(list, sales))).toEqual(['s']);
      expect(
        ids(componentsFor(list, { ...recruiter, department: 'SALES' })),
      ).toEqual(['s']);
    });

    it('drops it for another department and for a person with none', () => {
      const list = [component('s', { appliesToDepartments: ['sales'] })];
      expect(
        ids(componentsFor(list, { ...recruiter, department: 'Ops' })),
      ).toEqual([]);
      expect(ids(componentsFor(list, recruiter))).toEqual([]);
      expect(
        ids(componentsFor(list, { ...recruiter, department: null })),
      ).toEqual([]);
    });

    it('combines with roles: all lists must hold the person', () => {
      const list = [
        component('s', {
          appliesToDepartments: ['sales'],
          appliesToRoles: ['MANAGER'],
        }),
      ];
      expect(ids(componentsFor(list, sales))).toEqual([]);
    });

    it('an override beats the department scope', () => {
      const list = [component('s', { appliesToDepartments: ['sales'] })];
      const rate = {
        componentId: 's',
        exempt: false,
        kind: 'FLAT_PAISE' as const,
        value: 1,
        capPaise: null,
      };
      expect(
        ids(componentsFor(list, { ...recruiter, department: 'Ops' }, [rate])),
      ).toEqual(['s']);
      expect(
        ids(
          componentsFor(list, sales, [
            { ...rate, exempt: true, kind: null, value: null },
          ]),
        ),
      ).toEqual([]);
    });

    it('an override follows the series, so it holds on a later version', () => {
      const v2 = component('v2', { seriesId: 'v1' });
      const [only] = componentsFor([v2], recruiter, [
        {
          componentId: 'v1',
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 7,
          capPaise: null,
        },
      ]);
      expect(only).toMatchObject({ id: 'v2', value: 7 });
    });
  });
});
