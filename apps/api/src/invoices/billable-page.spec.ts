import type { Prisma } from '../generated/prisma/client.js';
import {
  DROP_DAY_OUTSIDE_NOTE,
  DROPPED_OUTSIDE_PERIOD_JOINING,
} from '../incentives/incentive-sync.js';
import { BILLED_JOINING } from '../common/in-force-invoice-line.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import {
  BILLABLE_JOINING,
  BILLABLE_JOINING_SQL,
  billablePage,
  billableSelectionTotal,
  containsPattern,
  DROPPED_BILLABLE_JOINING,
  type BillableRef,
} from './billable-page.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  role: 'BOSS' as const,
};
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(2),
  role: 'MANAGER' as const,
};
const RECRUITER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(3),
  role: 'RECRUITER' as const,
};

describe('containsPattern', () => {
  it('wraps a simple string in wildcards', () => {
    expect(containsPattern('software')).toBe('%software%');
  });

  it('escapes percentage signs', () => {
    expect(containsPattern('100%')).toBe('%100\\%%');
  });

  it('escapes underscores', () => {
    expect(containsPattern('john_doe')).toBe('%john\\_doe%');
  });

  it('escapes backslashes', () => {
    expect(containsPattern('c:\\path')).toBe('%c:\\\\path%');
  });

  it('escapes mixed special characters', () => {
    expect(containsPattern('10%_discount\\now')).toBe(
      '%10\\%\\_discount\\\\now%',
    );
  });

  it('handles empty query string', () => {
    expect(containsPattern('')).toBe('%%');
  });
});

describe('billablePage', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  let db: { $queryRaw: typeof queryRaw };

  beforeEach(() => {
    queryRaw = vi.fn();
    db = { $queryRaw: queryRaw };
  });

  it('returns empty refs when count is zero and skips the data query', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0 }]);

    const result = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 0,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(result).toEqual({ refs: [], total: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('defaults to total 0 when count query returns empty array', async () => {
    queryRaw.mockResolvedValueOnce([]);

    const result = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 0,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(result).toEqual({ refs: [], total: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('skips data query when skip is greater than or equal to total', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 5 }]);

    const result = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 5,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(result).toEqual({ refs: [], total: 5 });
    expect(queryRaw).toHaveBeenCalledTimes(1);

    queryRaw.mockResolvedValueOnce([{ total: 5 }]);
    const beyondResult = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 10,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(beyondResult).toEqual({ refs: [], total: 5 });
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('queries items when skip is less than total', async () => {
    const mockRefs: BillableRef[] = [
      { kind: 'JOINING', id: id(10) },
      { kind: 'SELECTION', id: id(20) },
    ];
    queryRaw
      .mockResolvedValueOnce([{ total: 25 }])
      .mockResolvedValueOnce(mockRefs);

    const result = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 0,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(result).toEqual({ refs: mockRefs, total: 25 });
    expect(queryRaw).toHaveBeenCalledTimes(2);

    // In tagged template calls: args[1] is items Sql, args[2] is take, args[3] is skip
    expect(queryRaw.mock.calls[1][2]).toBe(10); // take
    expect(queryRaw.mock.calls[1][3]).toBe(0); // skip
  });

  it('paginates correctly on middle page with offset math', async () => {
    const mockRefs: BillableRef[] = [{ kind: 'JOINING', id: id(11) }];
    queryRaw
      .mockResolvedValueOnce([{ total: 30 }])
      .mockResolvedValueOnce(mockRefs);

    const result = await billablePage(
      db as unknown as Prisma.TransactionClient,
      BOSS,
      {
        skip: 20,
        take: 10,
        today: '2026-10-24',
      },
    );

    expect(result).toEqual({ refs: mockRefs, total: 30 });
    expect(queryRaw).toHaveBeenCalledTimes(2);

    expect(queryRaw.mock.calls[1][2]).toBe(10); // take
    expect(queryRaw.mock.calls[1][3]).toBe(20); // skip
  });

  it('includes clientId and search q filter when provided', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0 }]);

    await billablePage(db as unknown as Prisma.TransactionClient, MANAGER, {
      clientId: id(100),
      q: 'Acme Corp_10%',
      skip: 0,
      take: 10,
      today: '2026-10-24',
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const itemsSql = queryRaw.mock.calls[0][1] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    expect(itemsSql.values).toContain(id(100));
    expect(itemsSql.values).toContain('%Acme Corp\\_10\\%%');
  });

  it('applies client scope for MANAGER caller', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0 }]);

    await billablePage(db as unknown as Prisma.TransactionClient, MANAGER, {
      skip: 0,
      take: 10,
      today: '2026-10-24',
    });

    const itemsSql = queryRaw.mock.calls[0][1] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    expect(itemsSql.values).toContain(MANAGER.id);
  });

  it('applies FALSE scope for RECRUITER caller', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0 }]);

    await billablePage(db as unknown as Prisma.TransactionClient, RECRUITER, {
      skip: 0,
      take: 10,
      today: '2026-10-24',
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('BILLABLE_JOINING_SQL (D-22470)', () => {
  const text = BILLABLE_JOINING_SQL.sql.replace(/\s+/g, ' ');

  it('is a live Joined submission or a live Dropped one dropped outside the period', () => {
    expect(text).toContain('s."archivedAt" IS NULL');
    expect(text).toContain(`s."stage" = 'JOINED' OR (`);
    expect(text).toContain(
      `s."stage" = 'DROPPED' AND j."droppedOn" IS NOT NULL`,
    );
    // No live replacement case: a drop inside the period opens one and stays unbillable.
    expect(text).toContain(
      'NOT EXISTS ( SELECT 1 FROM "replacement_cases" rc WHERE rc."originalJoiningId" = j."id"',
    );
  });

  it('matches the Prisma definition term for term (the twin of DROPPED_OUTSIDE_PERIOD_JOINING)', () => {
    expect(DROPPED_OUTSIDE_PERIOD_JOINING).toEqual({
      droppedOn: { not: null },
      submission: {
        AND: [
          {
            archivedAt: null,
            candidate: { archivedAt: null },
            requirement: { archivedAt: null },
          },
          { stage: 'DROPPED' },
          { stageChanges: { some: { toStage: 'JOINED' } } },
        ],
      },
      replacementCases: {
        every: { status: 'CANCELLED', note: DROP_DAY_OUTSIDE_NOTE },
      },
    });
    // A case cancelled because the drop day was corrected out of the period counts as no case, as in Prisma.
    expect(text).toContain(
      'NOT (rc."status" = \'CANCELLED\' AND rc."note" IS NOT DISTINCT FROM',
    );
    expect(BILLABLE_JOINING_SQL.values).toEqual([DROP_DAY_OUTSIDE_NOTE]);
    // LIVE_SUBMISSION's candidate and requirement terms, on the dropped branch.
    expect(text).toContain(
      'ca."archivedAt" IS NULL AND r."archivedAt" IS NULL',
    );
  });

  it("adds a Full client's drop inside the period, with no replacement linked (T-2523, D-22523)", () => {
    expect(BILLABLE_JOINING).toEqual({
      OR: [JOINED_JOINING, DROPPED_BILLABLE_JOINING],
    });
    const [outside, full] = DROPPED_BILLABLE_JOINING.OR as [
      Prisma.JoiningWhereInput,
      Prisma.JoiningWhereInput,
    ];
    expect(outside).toBe(DROPPED_OUTSIDE_PERIOD_JOINING);
    expect(full).toEqual({
      droppedOn: { not: null },
      submission: {
        AND: [
          {
            archivedAt: null,
            candidate: { archivedAt: null },
            requirement: { archivedAt: null },
          },
          { stage: 'DROPPED' },
          { stageChanges: { some: { toStage: 'JOINED' } } },
          // Zero and Pro rata stay out.
          { requirement: { client: { dropPayoutRule: 'FULL' } } },
        ],
      },
      OR: [
        { replacementCases: { none: { status: 'FULFILLED' } } },
        // Billed before the replacement was linked: its fee stays owed.
        BILLED_JOINING,
      ],
    });
    // The SQL joins the client; both lists leave billed placements out on their own, so BILLED_JOINING has no SQL term.
    expect(text).toContain(
      `OR (c."dropPayoutRule" = 'FULL' AND NOT EXISTS ( SELECT 1 FROM "replacement_cases" rc WHERE rc."originalJoiningId" = j."id" AND rc."status" = 'FULFILLED' ))`,
    );
    // The Full term sits inside the dropped branch, so never joined, archived and no drop day still refuse it.
    expect(text.indexOf(`c."dropPayoutRule"`)).toBeGreaterThan(
      text.indexOf('ca."archivedAt" IS NULL AND r."archivedAt" IS NULL'),
    );
  });

  it('needs a move to Joined in the stage log on the dropped branch (T-2508, D-22508a)', () => {
    // A drop from Selected has a drop day and no case too, but nobody joined: no fee is owed.
    const dropped = text.slice(text.indexOf(`s."stage" = 'DROPPED'`));
    expect(dropped).toContain(
      `AND EXISTS ( SELECT 1 FROM "submission_stage_changes" joined WHERE joined."submissionId" = s."id" AND joined."toStage" = 'JOINED' )`,
    );
  });

  it('is the per-joining condition of the billable list', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([{ total: 0 }]);
    await billablePage(
      { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
      BOSS,
      { skip: 0, take: 10, today: '2026-10-24' },
    );
    const items = queryRaw.mock.calls[0][1] as Prisma.Sql;
    expect(items.sql.replace(/\s+/g, ' ')).toContain(
      BILLABLE_JOINING_SQL.sql.replace(/\s+/g, ' '),
    );
    expect(items.sql).not.toContain(`s."stage" = 'JOINED' AND`);
  });
});

describe('billableSelectionTotal (T-2508)', () => {
  it('counts only the selections of the billable list, under the same scope and filters', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ total: 2 }]);
    const total = await billableSelectionTotal(
      { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
      BOSS,
      { today: '2026-10-24', q: 'deepa' },
    );
    expect(total).toBe(2);
    const items = queryRaw.mock.calls[0][1] as Prisma.Sql;
    expect(items.sql).toContain(`'SELECTION' AS "kind"`);
    expect(items.sql).not.toContain(`'JOINING' AS "kind"`);
    expect(items.sql).toContain(`c."feeModel" = 'PER_SELECTION'`);
    expect(items.values).toContain('%deepa%');
  });
});
