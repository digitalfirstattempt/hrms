import {
  dayRow,
  editableUntil,
  isMonthLocked,
  monthDays,
  monthTotals,
  sumCounts,
} from './daily-counts.js';

describe('editableUntil / isMonthLocked', () => {
  it('lets a month be edited until three days after its last day', () => {
    expect(editableUntil('2026-10')).toBe('2026-11-03');
    expect(isMonthLocked('2026-10', '2026-11-03')).toBe(false);
    expect(isMonthLocked('2026-10', '2026-11-04')).toBe(true);
  });

  it('crosses the year end and a short February', () => {
    expect(editableUntil('2026-12')).toBe('2027-01-03');
    expect(editableUntil('2027-02')).toBe('2027-03-03');
    expect(editableUntil('2028-02')).toBe('2028-03-03');
  });

  it('never locks the current or a later month', () => {
    expect(isMonthLocked('2026-11', '2026-11-30')).toBe(false);
    expect(isMonthLocked('2026-12', '2026-11-30')).toBe(false);
  });
});

describe('monthDays', () => {
  it('is the first day of the month up to the first of the next', () => {
    expect(monthDays('2026-12')).toEqual({
      gte: new Date('2026-12-01T00:00:00Z'),
      lt: new Date('2027-01-01T00:00:00Z'),
    });
  });
});

describe('sumCounts', () => {
  it('adds each count and gives zeros for nothing', () => {
    expect(sumCounts([])).toEqual({
      calls: 0,
      lineups: 0,
      interviews: 0,
      selections: 0,
    });
    expect(
      sumCounts([
        { calls: 10, lineups: 2, interviews: 1, selections: 0 },
        { calls: 5, lineups: 1, interviews: 0, selections: 1 },
      ]),
    ).toEqual({ calls: 15, lineups: 3, interviews: 1, selections: 1 });
  });
});

describe('dayRow', () => {
  it('writes the day as YYYY-MM-DD', () => {
    expect(
      dayRow({
        day: new Date('2026-10-14T00:00:00Z'),
        calls: 1,
        lineups: 2,
        interviews: 3,
        selections: 4,
      }),
    ).toEqual({
      day: '2026-10-14',
      calls: 1,
      lineups: 2,
      interviews: 3,
      selections: 4,
    });
  });
});

describe('monthTotals', () => {
  it('maps a grouped sum per person and leaves people with no rows out', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      {
        userId: 'a',
        _sum: { calls: 30, lineups: null, interviews: 2, selections: 1 },
      },
    ]);
    const db = { dailyCount: { groupBy } };
    const totals = await monthTotals(db as never, ['a', 'b'], '2026-10');
    expect(totals.get('a')).toEqual({
      calls: 30,
      lineups: 0,
      interviews: 2,
      selections: 1,
    });
    expect(totals.has('b')).toBe(false);
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['a', 'b'] }, day: monthDays('2026-10') },
      }),
    );
  });
});
