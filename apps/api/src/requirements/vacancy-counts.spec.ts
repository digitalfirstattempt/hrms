import { JOINED_LIVE } from './filled-rule.js';
import { addRequirement, emptyCounts, vacancyRows } from './vacancy-counts.js';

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

describe('vacancyRows', () => {
  const row = (n: number) => ({
    id: `r${n}`,
    clientId: 'c1',
    status: 'OPEN',
    openings: 2,
    _count: { submissions: 1 },
  });
  const chunks = async (rows: unknown[][]) => {
    const findMany = vi.fn();
    for (const chunk of rows) findMany.mockResolvedValueOnce(chunk);
    const out = [];
    for await (const chunk of vacancyRows(
      { requirement: { findMany } } as never,
      { status: 'OPEN' },
    )) {
      out.push(chunk);
    }
    return { findMany, out };
  };

  it('answers each job with its live Joined count, and stops at a short page', async () => {
    const { findMany, out } = await chunks([[row(1)]]);
    expect(out).toEqual([
      [{ id: 'r1', clientId: 'c1', status: 'OPEN', openings: 2, joined: 1 }],
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { status: 'OPEN' },
      select: { _count: { select: { submissions: { where: JOINED_LIVE } } } },
    });
  });

  it('reads on from the last id after a full page, and ends on an empty one', async () => {
    const full = Array.from({ length: 500 }, (_, i) => row(i));
    const { findMany, out } = await chunks([full, []]);
    expect(out.flat()).toHaveLength(500);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1][0]).toMatchObject({
      cursor: { id: 'r499' },
      skip: 1,
    });
  });
});
