import { describe, expect, it, vi } from 'vitest';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  findOpenReplacementCases,
  OPEN_CASES_CAP,
} from './open-replacement-case.js';

type Case = {
  status: 'OPEN' | 'FULFILLED';
  replacementJoiningId: string | null;
  originalJoining: {
    submission: {
      candidateId: string;
      candidate: { name: string };
      requirement: { clientId: string };
    };
  };
};

/** A case of candidate `who` at `clientId`; `by` is the joining it is linked to. */
const caseOf = (who: string, clientId = 'k1', by: string | null = null) =>
  ({
    status: by ? 'FULFILLED' : 'OPEN',
    replacementJoiningId: by,
    originalJoining: {
      submission: {
        candidateId: who,
        candidate: { name: `Deepa ${who}` },
        requirement: { clientId },
      },
    },
  }) satisfies Case;

const placement = (n: string, clientId = 'k1') => ({
  joiningId: `j-${n}`,
  candidateId: n,
  clientId,
});

function run(cases: Case[], placements: ReturnType<typeof placement>[]) {
  const findMany = vi.fn().mockResolvedValue(cases);
  return {
    findMany,
    found: findOpenReplacementCases(
      { replacementCase: { findMany } } as unknown as Parameters<
        typeof findOpenReplacementCases
      >[0],
      placements,
    ),
  };
}

describe('findOpenReplacementCases (T-2525, D-22523)', () => {
  it('reads nothing for no joined placement', async () => {
    const { findMany, found } = run([], []);
    expect((await found).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads the page once: open cases of its clients on live submissions, and its own links, capped', async () => {
    const { findMany, found } = run(
      [],
      [placement('a'), placement('b'), placement('c', 'k2')],
    );
    await found;
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        OR: [
          {
            status: 'OPEN',
            originalJoining: {
              submission: {
                AND: [
                  LIVE_SUBMISSION,
                  { requirement: { clientId: { in: ['k1', 'k2'] } } },
                ],
              },
            },
          },
          { replacementJoiningId: { in: ['j-a', 'j-b', 'j-c'] } },
        ],
      },
      orderBy: [{ status: 'desc' }, { deadlineOn: 'asc' }, { id: 'asc' }],
      take: OPEN_CASES_CAP + 3,
    });
  });

  it('warns every placement of the client, naming the nearest deadline and counting the rest', async () => {
    const { found } = run(
      [caseOf('x'), caseOf('y'), caseOf('z', 'k2')],
      [placement('a'), placement('b', 'k2')],
    );
    expect(await found).toEqual(
      new Map([
        ['j-a', { originalCandidateName: 'Deepa x', moreCount: 1 }],
        ['j-b', { originalCandidateName: 'Deepa z', moreCount: 0 }],
      ]),
    );
  });

  it('gives no warning at a client with no open case', async () => {
    const { found } = run([caseOf('x', 'k2')], [placement('a')]);
    expect((await found).size).toBe(0);
  });

  it('never offers a candidate as their own replacement', async () => {
    const own = run([caseOf('a')], [placement('a')]);
    expect((await own.found).size).toBe(0);
    const { found } = run([caseOf('a'), caseOf('x')], [placement('a')]);
    expect((await found).get('j-a')).toEqual({
      originalCandidateName: 'Deepa x',
      moreCount: 0,
    });
  });

  it('gives no warning once the joining is linked, even with another case open', async () => {
    const { found } = run(
      [caseOf('x', 'k1', 'j-a'), caseOf('y')],
      [placement('a'), placement('b')],
    );
    expect([...(await found).keys()]).toEqual(['j-b']);
  });
});
