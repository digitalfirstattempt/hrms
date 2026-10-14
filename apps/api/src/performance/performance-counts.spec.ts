import { monthDate, monthFirstDay, rankPeople } from './performance-counts.js';

const person = (
  id: string,
  name: string,
  submissions: number,
  joinings: number,
) => ({ id, name, submissions, joinings });

describe('rankPeople', () => {
  it('ranks by joinings first, then submissions', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 30, 1),
      person('b', 'Deepa B', 5, 3),
      person('c', 'Deepa C', 40, 1),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['b', 1],
      ['c', 2],
      ['a', 3],
    ]);
  });

  it('gives equal scores the same rank and skips the next one', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 4, 1),
      person('b', 'Deepa B', 4, 1),
      person('c', 'Deepa C', 2, 0),
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 1, 3]);
  });

  it('puts people with no activity last, all at the same rank', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 0, 0),
      person('b', 'Deepa B', 1, 0),
      person('c', 'Deepa C', 0, 0),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
    ]);
  });

  it('orders ties by name and does not change its input', () => {
    const input = [person('b', 'Zed', 1, 1), person('a', 'Ann', 1, 1)];
    expect(rankPeople(input).map((p) => p.id)).toEqual(['a', 'b']);
    expect(input.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('returns nothing for nobody', () => {
    expect(rankPeople([])).toEqual([]);
  });
});

describe('month keys', () => {
  it('turns a month into its first day', () => {
    expect(monthFirstDay('2026-10')).toBe('2026-10-01');
    expect(monthDate('2026-10').toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });
});
