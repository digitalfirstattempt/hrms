import { describe, expect, it, vi } from 'vitest';
import {
  earlierSeatJoinings,
  lockDropCases,
  MAX_SEAT_LINKS,
  walkSeat,
} from './seat-chain.js';

const follow = (links: Record<string, string>) =>
  vi.fn((id: string) => Promise.resolve(links[id] ?? null));

describe('walkSeat', () => {
  it('is empty with no link', async () => {
    await expect(walkSeat('a', follow({}))).resolves.toEqual([]);
  });

  it('gives one link, then a chain nearest first', async () => {
    await expect(walkSeat('c', follow({ c: 'a' }))).resolves.toEqual(['a']);
    await expect(walkSeat('d', follow({ d: 'c', c: 'a' }))).resolves.toEqual([
      'c',
      'a',
    ]);
  });

  it('stops at a cycle, also one back to the start', async () => {
    await expect(walkSeat('a', follow({ a: 'b', b: 'a' }))).resolves.toEqual([
      'b',
    ]);
    await expect(walkSeat('a', follow({ a: 'a' }))).resolves.toEqual([]);
  });

  it('stops after the maximum number of links', async () => {
    const next = vi.fn((id: string) => Promise.resolve(String(Number(id) + 1)));
    const walked = await walkSeat('0', next);
    expect(walked).toHaveLength(MAX_SEAT_LINKS);
    expect(next).toHaveBeenCalledTimes(MAX_SEAT_LINKS);
  });
});

describe('earlierSeatJoinings', () => {
  it('follows only fulfilled cases, from the replacement to the original', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({ originalJoiningId: 'c' })
      .mockResolvedValueOnce({ originalJoiningId: 'a' })
      .mockResolvedValueOnce(null);
    const tx = { replacementCase: { findFirst } } as unknown as Parameters<
      typeof earlierSeatJoinings
    >[0];
    await expect(earlierSeatJoinings(tx, 'd')).resolves.toEqual(['c', 'a']);
    expect(findFirst.mock.calls.map(([args]) => args.where)).toEqual(
      ['d', 'c', 'a'].map((replacementJoiningId) => ({
        replacementJoiningId,
        status: 'FULFILLED',
      })),
    );
  });
});

describe('lockDropCases (T-2546)', () => {
  it('locks only the case rows of the submission, in a mode a reminder history row does not wait for', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
    await lockDropCases(tx as never, 's-1');
    const [sql, id] = tx.$queryRaw.mock.calls[0] as [string[], string];
    expect(sql.join('?')).toContain('FOR NO KEY UPDATE OF rc');
    expect(id).toBe('s-1');
  });
});
