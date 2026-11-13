import { FUNNEL_STAGES } from '@fa/shared';
import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MyOverviewService } from './my-overview.service.js';
import { conversions, funnelSteps, percentOf } from './my-overview.js';
import { TeamTargetsService } from './team-targets.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('funnel helpers', () => {
  it('shows a funnel with no counts as zero at every stage and no percent', () => {
    const steps = funnelSteps({ reached: [], dropped: 0 });
    expect(steps).toHaveLength(FUNNEL_STAGES.length);
    expect(steps.every((s) => s.reached === 0)).toBe(true);
    const conv = conversions({ reached: [], dropped: 0 }, null, 0);
    expect(conv).toHaveLength(FUNNEL_STAGES.length - 1);
    expect(conv[0]).toMatchObject({ from: FUNNEL_STAGES[0], to: FUNNEL_STAGES[1], ownPercent: null, teamPercent: null });
  });

  it('gives the person own conversion and the pooled team conversion step by step', () => {
    const own = { reached: [10, 5, 1], dropped: 0 };
    const team = { reached: [100, 40], dropped: 0 };
    const conv = conversions(own, team, 5);
    expect(conv[0]).toMatchObject({ ownPercent: 50, teamPercent: 40 });
    // the team has no count past the second step: 0 of 40 is 0%, and 0 of 0 has no percent
    expect(conv[1]).toMatchObject({ ownPercent: 20, teamPercent: 0 });
    expect(conv[2]).toMatchObject({ ownPercent: 0, teamPercent: null });
  });

  it('rounds a percent to one decimal and has none for an empty whole', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(2, 3)).toBe(66.7);
    expect(percentOf(1, 0)).toBeNull();
  });
});

describe('services read the current India month when no time is passed', () => {
  it('lists team targets for this month and sets one for this month', async () => {
    const db = {
      user: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue({ id: 'tl1' }) },
      performanceTeamTarget: {
        findMany: vi.fn().mockResolvedValue([]),
        upsert: vi.fn().mockResolvedValue({
          teamLeadId: 'tl1',
          submissionsTarget: 1,
          joiningsTarget: 1,
          setBy: { id: 'm', name: 'M' },
          updatedAt: NOW,
        }),
      },
      submission: { count: vi.fn() },
      $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(db)),
    };
    const svc = new TeamTargetsService(db as unknown as PrismaService);
    const user = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: null };
    const page = await svc.list(user, { page: 1, pageSize: 20 });
    expect(page.month).toBe('2026-11');
    const set = await svc.set(user, { teamLeadId: 'tl1', month: '2026-11', submissionsTarget: 1, joiningsTarget: 1 });
    expect(set.month).toBe('2026-11');
  });

  it('reads my performance for this month and tolerates a person with no line manager', async () => {
    const db = {
      user: { findMany: vi.fn().mockResolvedValue([]) },
      submission: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
      submissionStageChange: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof db) => unknown) => fn(db)) };
    const svc = new MyOverviewService(prisma as unknown as PrismaService);
    const out = await svc.overview(
      { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER', reportsToId: null },
      {},
    );
    expect(out.month).toBe('2026-11');
    expect(out.submissions).toBe(0);
    expect(out.funnel.every((s) => s.reached === 0)).toBe(true);
  });
});
