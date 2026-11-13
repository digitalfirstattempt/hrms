import { APP_SETTINGS, type AppSettingKey } from '@fa/shared';
import { vi } from 'vitest';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { LeaderboardQuery } from './dto/performance.query.js';
import { rankByScore, rankPeople } from './performance-counts.js';
import { PerformanceService } from './performance.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-0000000000a1';
const TL = '00000000-0000-4000-8000-0000000000a2';
const ANN = '00000000-0000-4000-8000-0000000000a3';
/** 9 Oct 2026, 10:00 in India. */
const NOW = new Date('2026-10-09T04:30:00Z');

function setup() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { findMany: vi.fn().mockResolvedValue([]) },
    submission: { groupBy: vi.fn().mockResolvedValue([]) },
    performanceTarget: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    dailyCount: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  const prisma = { ...db, $transaction: vi.fn((fn: (c: typeof db) => unknown) => fn(db)) };
  const settings = {
    get: vi.fn((key: AppSettingKey) =>
      Promise.resolve(key === 'performance.teamLeadTargets' ? false : APP_SETTINGS[key].default),
    ),
  };
  return {
    db,
    service: new PerformanceService(prisma as unknown as PrismaService, settings as unknown as AppSettingsService),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('PerformanceService with the current time', () => {
  it('reads the leaderboard for this India month when no month is asked', async () => {
    const { service } = setup();
    const page = await service.leaderboard(
      { agencyId: AGENCY, id: ME, role: 'MANAGER', reportsToId: null },
      { page: 1, pageSize: 10 } as LeaderboardQuery,
    );
    expect(page.month).toBe('2026-10');
  });

  it('shows rows with no activity as zeros and filters by a name that matches nobody to an empty page', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([{ id: ANN, name: 'Deepa A', reportsTo: null }]);
    const all = await service.leaderboard(
      { agencyId: AGENCY, id: ME, role: 'MANAGER', reportsToId: null },
      { page: 1, pageSize: 10 } as LeaderboardQuery,
      NOW,
    );
    expect(all.items[0]).toMatchObject({
      submissions: 0,
      joinings: 0,
      interviews: 0,
      selections: 0,
      submissionsTarget: 0,
      joiningsTarget: 0,
      activity: { calls: 0, lineups: 0, interviews: 0, selections: 0 },
    });
    const none = await service.leaderboard(
      { agencyId: AGENCY, id: ME, role: 'MANAGER', reportsToId: null },
      { page: 1, pageSize: 10, q: 'zzz' } as LeaderboardQuery,
      NOW,
    );
    expect(none).toMatchObject({ total: 0, items: [] });
  });

  it('gives a person who is not in their own group rank 1 of 1 with zero figures', async () => {
    const { db, service } = setup();
    // the group of colleagues under the same team lead does not include the caller
    db.user.findMany.mockResolvedValue([]);
    const res = await service.mine(
      { agencyId: AGENCY, id: ANN, role: 'RECRUITER', reportsToId: TL },
      { month: undefined },
    );
    expect(res).toMatchObject({
      month: '2026-10',
      submissions: 0,
      joinings: 0,
      interviews: 0,
      selections: 0,
      score: 0,
      badges: [],
      submissionsTarget: 0,
      joiningsTarget: 0,
      todaySubmissions: 0,
      dailySubmissionsTarget: 0,
      rank: 1,
      outOf: 1,
    });
  });

  it('reads the signed-in person own month when they have no line manager', async () => {
    const { db, service } = setup();
    db.submission.groupBy
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 4 } }])
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 1 } }]);
    const res = await service.mine(
      { agencyId: AGENCY, id: ANN, role: 'RECRUITER', reportsToId: null },
      { month: '2026-10' },
      NOW,
    );
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(res).toMatchObject({ submissions: 4, joinings: 1, rank: 1, outOf: 1 });
  });
});

describe('ranking ties', () => {
  const p = (id: string, name: string, joinings: number, submissions: number, score = 0) => ({
    id,
    name,
    joinings,
    submissions,
    score,
  });

  it('shares a rank for equal joinings and submissions and skips the next rank', () => {
    const ranked = rankPeople([p('a', 'Asha', 2, 5), p('b', 'Bea', 2, 5), p('c', 'Cleo', 2, 4), p('d', 'Dee', 3, 0)]);
    expect(ranked.map((r) => [r.name, r.rank])).toEqual([
      ['Dee', 1],
      ['Asha', 2],
      ['Bea', 2],
      ['Cleo', 4],
    ]);
  });

  it('breaks an exact tie by name, then id, for order only', () => {
    const ranked = rankPeople([p('b', 'Same', 1, 1), p('a', 'Same', 1, 1)]);
    expect(ranked.map((r) => r.id)).toEqual(['a', 'b']);
    expect(ranked.map((r) => r.rank)).toEqual([1, 1]);
  });

  it('ranks by score first, then joinings, then submissions', () => {
    const ranked = rankByScore([p('a', 'Asha', 5, 9, 10), p('b', 'Bea', 1, 1, 30), p('c', 'Cleo', 2, 2, 10)]);
    expect(ranked.map((r) => [r.name, r.rank])).toEqual([
      ['Bea', 1],
      ['Asha', 2],
      ['Cleo', 3],
    ]);
  });

  it('ranks nobody as an empty list', () => {
    expect(rankPeople([])).toEqual([]);
  });
});
