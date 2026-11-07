import {
  audienceIds,
  NOTIFICATION_AUDIENCE_MAX,
} from './notification-audience.js';
import { reportingAudience } from './data-scope.js';

describe('audienceIds', () => {
  const author = { id: 'author', agencyId: 'agency-1' };
  const people = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `u${i}` }));
  const db = (found: { id: string }[]) => {
    const findMany = vi.fn().mockResolvedValue(found);
    return { db: { user: { findMany } } as never, findMany };
  };

  it('reads active people in the audience except the author, bounded', async () => {
    const { db: client, findMany } = db(people(2));
    const ids = await audienceIds(client, author, { role: 'TL' });
    expect(ids).toEqual(['u0', 'u1']);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { role: 'TL' },
          { agencyId: 'agency-1', archivedAt: null, id: { not: 'author' } },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: NOTIFICATION_AUDIENCE_MAX + 1,
    });
  });

  it('cuts an audience past the limit to the limit', async () => {
    const { db: client } = db(people(NOTIFICATION_AUDIENCE_MAX + 1));
    const ids = await audienceIds(client, author, {});
    expect(ids).toHaveLength(NOTIFICATION_AUDIENCE_MAX);
  });
});

describe('reportingAudience', () => {
  it('is three levels below the Owner, which is everyone but another Owner', () => {
    expect(
      reportingAudience({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'o',
        role: 'BOSS',
      }),
    ).toEqual({
      OR: [
        { reportsToId: 'o' },
        { reportsTo: { reportsToId: 'o' } },
        { reportsTo: { reportsTo: { reportsToId: 'o' } } },
      ],
    });
  });

  it('is two levels below anyone else', () => {
    expect(
      reportingAudience({
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'm',
        role: 'MANAGER',
      }),
    ).toEqual({
      OR: [{ reportsToId: 'm' }, { reportsTo: { reportsToId: 'm' } }],
    });
  });
});
