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
});
