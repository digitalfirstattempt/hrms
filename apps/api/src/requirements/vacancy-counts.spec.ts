import { addRequirement, emptyCounts } from './vacancy-counts.js';

describe('addRequirement', () => {
  it('splits openings into filled and the status state', () => {
    const c = emptyCounts();
    addRequirement(c, { status: 'OPEN', openings: 5, joined: 2 });
    addRequirement(c, { status: 'ON_HOLD', openings: 3, joined: 1 });
    addRequirement(c, { status: 'CLOSED', openings: 4, joined: 4 });
    addRequirement(c, { status: 'CLOSED', openings: 2, joined: 0 });
    expect(c).toEqual({
      jobs: 4,
      openings: 14,
      open: 3,
      filled: 7,
      onHold: 2,
      cancelled: 2,
    });
    expect(c.filled + c.open + c.onHold + c.cancelled).toBe(c.openings);
  });

  it('never counts more filled than openings', () => {
    const c = emptyCounts();
    addRequirement(c, { status: 'OPEN', openings: 2, joined: 5 });
    expect(c).toMatchObject({ openings: 2, filled: 2, open: 0 });
  });

  it('an approved hold (T-1734) moves the unfilled openings from open to on hold, then to cancelled on close', () => {
    const job = { openings: 5, joined: 2 };
    const count = (status: 'OPEN' | 'ON_HOLD' | 'CLOSED') => {
      const c = emptyCounts();
      addRequirement(c, { ...job, status });
      return c;
    };
    expect(count('OPEN')).toMatchObject({ open: 3, onHold: 0, filled: 2 });
    expect(count('ON_HOLD')).toMatchObject({ open: 0, onHold: 3, filled: 2 });
    expect(count('CLOSED')).toMatchObject({
      onHold: 0,
      cancelled: 3,
      filled: 2,
    });
  });
});
