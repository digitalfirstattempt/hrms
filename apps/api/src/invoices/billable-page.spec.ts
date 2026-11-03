import type { Prisma } from '../generated/prisma/client.js';
import { billablePage, containsPattern } from './billable-page.js';

type Db = Prisma.TransactionClient;

/** A transaction client whose raw queries answer in order: the count first, then the rows. */
function fakeDb(...answers: unknown[]) {
  const $queryRaw = vi.fn();
  for (const answer of answers) $queryRaw.mockResolvedValueOnce(answer);
  return { db: { $queryRaw } as unknown as Db, $queryRaw };
}

/** The Prisma.Sql values the list's union was built with (the first raw query's argument). */
function unionOf($queryRaw: ReturnType<typeof vi.fn>, call = 0) {
  const args = $queryRaw.mock.calls[call] as unknown[];
  return args[1] as { sql: string; values: unknown[] };
}

const BOSS = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'BOSS' as const,
};

describe('containsPattern', () => {
  it('wraps the text in % so it matches anywhere', () => {
    expect(containsPattern('deepa')).toBe('%deepa%');
  });

  it('escapes the LIKE wildcards and the escape character itself', () => {
    expect(containsPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});

describe('billablePage', () => {
  it('returns no rows, without a second query, when the page is past the end', async () => {
    const { db, $queryRaw } = fakeDb([{ total: 3 }]);
    const page = await billablePage(db, BOSS, {
      skip: 3,
      take: 20,
      today: '2026-11-03',
    });
    expect(page).toEqual({ refs: [], total: 3 });
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reports a total of zero when the count returns nothing', async () => {
    const { db, $queryRaw } = fakeDb([]);
    const page = await billablePage(db, BOSS, {
      skip: 0,
      take: 20,
      today: '2026-11-03',
    });
    expect(page).toEqual({ refs: [], total: 0 });
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });

  it('pages the union in date order with the limit and offset, and returns the refs', async () => {
    const refs = [
      { kind: 'JOINING', id: 'j-1' },
      { kind: 'SELECTION', id: 's-1' },
    ];
    const { db, $queryRaw } = fakeDb([{ total: 7 }], refs);
    const page = await billablePage(db, BOSS, {
      skip: 4,
      take: 2,
      today: '2026-11-03',
    });
    expect(page).toEqual({ refs, total: 7 });
    expect($queryRaw).toHaveBeenCalledTimes(2);

    const [, union, take, skip] = $queryRaw.mock.calls[1] as unknown[];
    expect(union).toEqual(expect.objectContaining({ sql: expect.any(String) }));
    expect(take).toBe(2);
    expect(skip).toBe(4);
  });

  it('counts zero rows when the count result has no total field', async () => {
    const { db } = fakeDb([{}]);
    const page = await billablePage(db, BOSS, {
      skip: 0,
      take: 20,
      today: '2026-11-03',
    });
    expect(page.total).toBe(0);
  });

  it('builds both halves of the union: per joining and per selection', async () => {
    const { db, $queryRaw } = fakeDb([{ total: 0 }]);
    await billablePage(db, BOSS, { skip: 0, take: 20, today: '2026-11-03' });
    const union = unionOf($queryRaw);
    expect(union.sql).toContain('\'JOINING\' AS "kind"');
    expect(union.sql).toContain('\'SELECTION\' AS "kind"');
    expect(union.sql).toContain('UNION ALL');
    // The count runs over the union with no client or search filter.
    expect(union.sql).not.toContain('AND c."id" =');
    expect(union.sql).not.toContain('ILIKE');
    expect(union.values).toContain('2026-11-03');
  });

  it('adds the client and search filters when they are given', async () => {
    const clientId = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
    const { db, $queryRaw } = fakeDb([{ total: 0 }]);
    await billablePage(db, BOSS, {
      clientId,
      q: 'Deepa_1',
      skip: 0,
      take: 20,
      today: '2026-11-03',
    });
    const union = unionOf($queryRaw);
    expect(union.sql).toContain('AND c."id" =');
    expect(union.sql).toContain('ca."name" ILIKE');
    expect(union.values).toContain(clientId);
    expect(union.values).toContain('%Deepa\\_1%');
  });

  it('limits a manager to the clients they manage, and nobody to clients when the role has no billing access', async () => {
    const manager = { id: 'mgr-1', role: 'MANAGER' as const };
    const managed = fakeDb([{ total: 0 }]);
    await billablePage(managed.db, manager, {
      skip: 0,
      take: 20,
      today: '2026-11-03',
    });
    expect(unionOf(managed.$queryRaw).values).toContain('mgr-1');

    const recruiter = { id: 'rec-1', role: 'RECRUITER' as const };
    const none = fakeDb([{ total: 0 }]);
    await billablePage(none.db, recruiter, {
      skip: 0,
      take: 20,
      today: '2026-11-03',
    });
    expect(unionOf(none.$queryRaw).sql).toContain('FALSE');
  });
});
