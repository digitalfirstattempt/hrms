import { vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TrendsService } from './trends.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';

describe('TrendsService with the current time', () => {
  afterEach(() => vi.useRealTimers());

  it('ends the six months at this India month when no time is passed', async () => {
    vi.useFakeTimers();
    // 20:00 UTC on 30 Nov is already December in India
    vi.setSystemTime(new Date('2026-11-30T20:00:00Z'));
    const db = {
      submission: { count: vi.fn().mockResolvedValue(0) },
      invoice: { aggregate: vi.fn().mockResolvedValue({ _sum: {} }) },
    };
    const prisma = { $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)) };
    const out = await new TrendsService(prisma as unknown as PrismaService).get({
      agencyId: AGENCY,
      id: 'u1',
      reportsToId: null,
      role: 'RECRUITER',
    });
    expect(out.months.at(-1)?.month).toBe('2026-12');
    expect(out.months).toHaveLength(6);
  });
});
