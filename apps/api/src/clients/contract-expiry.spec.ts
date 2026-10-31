import { addDays } from '../common/date-only.js';
import { contractEndsInDays, contractsEnding } from './contract-expiry.js';

const TODAY = '2026-11-01';
const day = (value: string | null) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;
const client = (endsOn: string | null, extra = {}) => ({
  status: 'ACTIVE' as const,
  archivedAt: null,
  contractEndsOn: day(endsOn),
  ...extra,
});

describe('contractEndsInDays (T-773)', () => {
  it.each([
    [0, 0],
    [1, 1],
    [6, 6],
    [7, 7],
  ])('a contract ending in %d days gives %d', (offset, expected) => {
    expect(contractEndsInDays(client(addDays(TODAY, offset)), TODAY)).toBe(
      expected,
    );
  });

  it('gives null for a contract 8 days away, one already over and none', () => {
    expect(contractEndsInDays(client(addDays(TODAY, 8)), TODAY)).toBeNull();
    expect(contractEndsInDays(client(addDays(TODAY, -1)), TODAY)).toBeNull();
    expect(contractEndsInDays(client(null), TODAY)).toBeNull();
  });

  it('gives null for a closed or archived client, and keeps on hold', () => {
    const soon = addDays(TODAY, 3);
    expect(
      contractEndsInDays(client(soon, { status: 'CLOSED' }), TODAY),
    ).toBeNull();
    expect(
      contractEndsInDays(client(soon, { archivedAt: new Date() }), TODAY),
    ).toBeNull();
    expect(contractEndsInDays(client(soon, { status: 'ON_HOLD' }), TODAY)).toBe(
      3,
    );
  });
});

describe('contractsEnding (T-773)', () => {
  const setup = (
    rows: {
      id: string;
      code: number;
      name: string;
      contractEndsOn: Date | null;
    }[],
    total: number,
  ) => {
    const findMany = vi.fn().mockResolvedValue(rows);
    const count = vi.fn().mockResolvedValue(total);
    const db = { client: { findMany, count } } as unknown as Parameters<
      typeof contractsEnding
    >[0];
    return { db, findMany, count };
  };
  const MANAGER = { id: 'm1', role: 'MANAGER' as const, reportsToId: null };

  it("counts the caller's live clients ending today to 7 days away, soonest first", async () => {
    const { db, findMany, count } = setup(
      [
        {
          id: 'c1',
          code: 4,
          name: 'Deepa Textiles',
          contractEndsOn: day('2026-11-07'),
        },
      ],
      3,
    );
    const alert = await contractsEnding(db, MANAGER, TODAY);
    expect(alert).toEqual({
      withinDays: 7,
      total: 3,
      items: [
        {
          id: 'c1',
          code: 4,
          name: 'Deepa Textiles',
          contractEndsOn: '2026-11-07',
          daysLeft: 6,
        },
      ],
    });
    const where = findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      AND: [
        { managerId: 'm1' },
        {
          archivedAt: null,
          status: { not: 'CLOSED' },
          contractEndsOn: { gte: day(TODAY), lte: day('2026-11-08') },
        },
      ],
    });
    expect(count.mock.calls[0][0].where).toEqual(where);
    expect(findMany.mock.calls[0][0].orderBy).toEqual([
      { contractEndsOn: 'asc' },
      { code: 'asc' },
    ]);
  });
});
