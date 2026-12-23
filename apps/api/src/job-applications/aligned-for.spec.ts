import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { alignedJobOf, newestAlignments } from './aligned-for.js';

const caller = { agencyId: 'a-1' };
const applied = new Date('2026-12-01T05:00:00Z');
const row = (candidateId: string | null) => ({
  createdAt: applied,
  candidate: candidateId ? { id: candidateId } : null,
});
const job = {
  id: 'r-2',
  code: 9,
  title: 'Accountant',
  client: { id: 'c-2', name: 'Deepa Foods' },
};

describe('newestAlignments (T-2510)', () => {
  it('reads nothing when no row is converted, or for no rows', async () => {
    const findMany = vi.fn();
    const db = { submission: { findMany } } as never;
    expect((await newestAlignments(db, caller, [row(null)])).size).toBe(0);
    expect((await newestAlignments(db, caller, [])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads the newest live submission once per candidate, in the caller’s agency on both sides', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { candidateId: 'c-1', createdAt: applied, requirement: job },
      ]);
    const newest = await newestAlignments(
      { submission: { findMany } } as never,
      caller,
      [row('c-1'), row('c-1'), row('c-9'), row(null)],
    );
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        AND: [
          { candidateId: { in: ['c-1', 'c-9'] } },
          LIVE_SUBMISSION,
          { candidate: { agencyId: 'a-1' } },
          { requirement: { client: { agencyId: 'a-1' } } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['candidateId'],
    });
    expect([...newest]).toEqual([['c-1', { createdAt: applied, job }]]);
  });
});

describe('alignedJobOf (T-2510)', () => {
  const at = (iso: string) =>
    new Map([['c-1', { createdAt: new Date(iso), job }]]);

  it('is the job put on at or after the application', () => {
    expect(alignedJobOf(row('c-1'), at('2026-12-01T05:00:00Z'))).toBe(job);
    expect(alignedJobOf(row('c-1'), at('2026-12-05T05:00:00Z'))).toBe(job);
  });

  it('is null for an older submission, another candidate or no candidate', () => {
    expect(alignedJobOf(row('c-1'), at('2026-12-01T04:59:59.999Z'))).toBeNull();
    expect(alignedJobOf(row('c-2'), at('2026-12-05T05:00:00Z'))).toBeNull();
    expect(alignedJobOf(row(null), at('2026-12-05T05:00:00Z'))).toBeNull();
  });
});
